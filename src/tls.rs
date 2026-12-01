//! TLS for the sync listener, done with rustls 0.23 (ring 0.17, which builds on every target we ship, Windows arm64 included).
//!
//! `tiny_http` has no TLS of its own any more: it serves plain HTTP on a loopback-only port, and this module accepts the
//! network connections, does the TLS handshake and pipes the decrypted bytes to it. `tiny_http` therefore sees every
//! client as 127.0.0.1:<some port>; `peer_ip` turns that port back into the real address of the device.

use rustls::pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer};
use rustls::{ServerConfig, ServerConnection};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{IpAddr, Shutdown, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, OnceLock,
    },
    thread,
    time::Duration,
};

type Peers = Mutex<HashMap<u16, IpAddr>>;
static PEERS: OnceLock<Peers> = OnceLock::new();

fn peers() -> std::sync::MutexGuard<'static, HashMap<u16, IpAddr>> {
    PEERS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

/// The real address of the device behind a loopback connection that `serve` forwarded (keyed by that connection's local port).
pub fn peer_ip(forwarded_port: u16) -> Option<IpAddr> {
    peers().get(&forwarded_port).copied()
}

pub fn config(cert_pem: &[u8], key_pem: &[u8]) -> Result<Arc<ServerConfig>, String> {
    let certs = CertificateDer::pem_slice_iter(cert_pem).collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    let key = PrivateKeyDer::from_pem_slice(key_pem).map_err(|e| e.to_string())?;
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(cfg))
}

/// Accept connections until `stop` is set, forwarding each (decrypted) to the plain server on 127.0.0.1:`inner_port`.
pub fn serve(listener: TcpListener, inner_port: u16, cfg: Arc<ServerConfig>, stop: Arc<AtomicBool>) {
    for conn in listener.incoming() {
        if stop.load(Ordering::SeqCst) {
            break;
        }
        let Ok(tcp) = conn else { continue };
        let cfg = cfg.clone();
        thread::spawn(move || pipe(tcp, inner_port, cfg));
    }
}

fn flush(conn: &mut ServerConnection, tcp: &mut TcpStream) -> std::io::Result<()> {
    while conn.wants_write() {
        conn.write_tls(tcp)?;
    }
    tcp.flush()
}

fn pipe(tcp: TcpStream, inner_port: u16, cfg: Arc<ServerConfig>) {
    let _ = tcp.set_nodelay(true);
    let ip = tcp.peer_addr().ok().map(|a| a.ip());
    let Ok(inner) = TcpStream::connect(("127.0.0.1", inner_port)) else { return };
    let _ = inner.set_nodelay(true);
    let Ok(key) = inner.local_addr().map(|a| a.port()) else { return };
    if let Some(ip) = ip {
        peers().insert(key, ip);
    }
    let Ok(conn) = ServerConnection::new(cfg) else {
        peers().remove(&key);
        return;
    };
    let conn = Arc::new(Mutex::new(conn));
    let (Ok(mut tcp_in), Ok(mut tcp_out), Ok(mut inner_rd), Ok(mut inner_wr)) = (tcp.try_clone(), tcp.try_clone(), inner.try_clone(), inner.try_clone()) else {
        peers().remove(&key);
        return;
    };

    // inner server -> device
    let up = {
        let conn = conn.clone();
        thread::spawn(move || {
            let mut buf = [0u8; 32 * 1024];
            loop {
                match inner_rd.read(&mut buf) {
                    Ok(0) | Err(_) => {
                        let mut c = conn.lock().unwrap_or_else(|e| e.into_inner());
                        c.send_close_notify();
                        let _ = flush(&mut c, &mut tcp_out);
                        let _ = tcp_out.shutdown(Shutdown::Both);
                        break;
                    }
                    Ok(n) => {
                        let mut c = conn.lock().unwrap_or_else(|e| e.into_inner());
                        if c.writer().write_all(&buf[..n]).is_err() || flush(&mut c, &mut tcp_out).is_err() {
                            let _ = tcp_out.shutdown(Shutdown::Both);
                            break;
                        }
                    }
                }
            }
        })
    };

    // device -> inner server (this thread also drives the handshake)
    let _ = tcp_in.set_read_timeout(Some(Duration::from_secs(15)));
    let mut buf = [0u8; 32 * 1024];
    'outer: loop {
        let n = match tcp_in.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        let mut c = conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut cur = &buf[..n];
        while !cur.is_empty() {
            if c.read_tls(&mut cur).is_err() {
                break 'outer;
            }
            if c.process_new_packets().is_err() {
                let _ = flush(&mut c, &mut tcp_in); // sends the alert
                break 'outer;
            }
            let mut plain = [0u8; 16 * 1024];
            loop {
                match c.reader().read(&mut plain) {
                    Ok(0) => break 'outer, // the device closed the connection cleanly
                    Ok(m) => {
                        if inner_wr.write_all(&plain[..m]).is_err() {
                            break 'outer;
                        }
                    }
                    Err(_) => break, // nothing more for now
                }
            }
        }
        if flush(&mut c, &mut tcp_in).is_err() {
            break;
        }
        if !c.is_handshaking() {
            let _ = tcp_in.set_read_timeout(None);
        }
    }
    let _ = inner.shutdown(Shutdown::Both);
    let _ = tcp.shutdown(Shutdown::Both);
    let _ = up.join();
    peers().remove(&key);
}

#[cfg(test)]
mod tests {
    use super::*;
    use rustls::pki_types::ServerName;

    #[test]
    fn serves_https_and_reports_the_peer() {
        let ck = rcgen::generate_simple_self_signed(vec!["localhost".to_string()]).unwrap();
        let cert_pem = ck.cert.pem();
        let key_pem = ck.signing_key.serialize_pem();
        let cfg = config(cert_pem.as_bytes(), key_pem.as_bytes()).unwrap();
        let inner = Arc::new(tiny_http::Server::http(("127.0.0.1", 0)).unwrap());
        let inner_port = inner.server_addr().to_ip().unwrap().port();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        thread::spawn(move || serve(listener, inner_port, cfg, stop));
        thread::spawn(move || {
            for mut rq in inner.incoming_requests() {
                let ip = rq.remote_addr().and_then(|a| peer_ip(a.port())).map(|i| i.to_string()).unwrap_or_default();
                let mut body = String::new();
                rq.as_reader().read_to_string(&mut body).unwrap();
                let big = "x".repeat(300_000);
                let _ = rq.respond(tiny_http::Response::from_string(format!("{ip}|{body}|{big}")));
            }
        });
        let mut roots = rustls::RootCertStore::empty();
        roots.add(CertificateDer::from_pem_slice(cert_pem.as_bytes()).unwrap()).unwrap();
        let ccfg = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth();
        for round in 0..3 {
            let mut conn = rustls::ClientConnection::new(Arc::new(ccfg.clone()), ServerName::try_from("localhost").unwrap()).unwrap();
            let mut sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let mut tls = rustls::Stream::new(&mut conn, &mut sock);
            let payload = format!("hello{round}");
            write!(tls, "POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}", payload.len()).unwrap();
            let mut out = Vec::new();
            let _ = tls.read_to_end(&mut out);
            let text = String::from_utf8_lossy(&out);
            assert!(text.contains(&format!("127.0.0.1|{payload}|xxx")), "round {round}: {}", &text[..text.len().min(200)]);
            assert!(text.len() > 300_000);
        }
    }
}
