//! Sign in with Falvion, desktop side. The app signs in through the web app's server (web/functions/auth/native), so the only job here
//! is catching the way back: the system browser ends up at http://127.0.0.1:<port>/falvion/return?ticket=..&state=.. (or ?error=..&state=..),
//! this keeps it for a moment, and the app's page picks it up from /falvion/pending. A ticket is useless without the PKCE verifier the
//! page keeps to itself, so another program planting or reading one gains nothing.
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tiny_http::{Header, Request, Response};

static PENDING: OnceLock<Mutex<Option<(Instant, String)>>> = OnceLock::new();
const KEEP: Duration = Duration::from_secs(300);

fn slot() -> &'static Mutex<Option<(Instant, String)>> {
    PENDING.get_or_init(|| Mutex::new(None))
}

fn hdr(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| percent_encoding::percent_decode_str(&v.replace('+', " ")).decode_utf8_lossy().into_owned())
    })
}

fn clean(s: String, max: usize) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_' || *c == '.').take(max).collect()
}

const PAGE: &str = "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Board Roamer</title><body style=\"font:16px system-ui;background:#0a1113;color:#e8f0ee;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;text-align:center\"><div style=\"padding:24px\"><h2 style=\"margin:0 0 8px\">@@TITLE@@</h2><p style=\"opacity:.75\">You can close this tab and go back to Board Roamer.</p></div></body>";

/// GET /falvion/return  where the browser lands after Falvion.
pub fn on_return(rq: Request, query: &str) {
    let state = clean(param(query, "state").unwrap_or_default(), 64);
    let ticket = clean(param(query, "ticket").unwrap_or_default(), 3900);
    let error = clean(param(query, "error").unwrap_or_default(), 40);
    let ok = !ticket.is_empty() && !state.is_empty();
    if !state.is_empty() && (ok || !error.is_empty()) {
        let v = serde_json::json!({ "state": state, "ticket": ticket, "error": error });
        *slot().lock().unwrap() = Some((Instant::now(), v.to_string()));
    }
    let title = if ok { "Signed in" } else { "Sign-in didn’t finish" };
    let _ = rq.respond(
        Response::from_string(PAGE.replace("@@TITLE@@", title))
            .with_header(hdr("Content-Type", "text/html; charset=utf-8"))
            .with_header(hdr("Cache-Control", "no-store"))
            .with_header(hdr("Referrer-Policy", "no-referrer")),
    );
}

/// GET /falvion/pending  what came back, once ("{}" when nothing did). Only the app's own page may ask.
pub fn pending(rq: Request) {
    let own = rq
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case("origin"))
        .map_or(true, |h| h.value.as_str().starts_with("http://127.0.0.1:"));
    let body = if !own {
        "{}".to_string()
    } else {
        match slot().lock().unwrap().take() {
            Some((at, v)) if at.elapsed() < KEEP => v,
            _ => "{}".to_string(),
        }
    };
    let _ = rq.respond(
        Response::from_string(body)
            .with_header(hdr("Content-Type", "application/json"))
            .with_header(hdr("Cache-Control", "no-store")),
    );
}
