package com.boardroamer.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Fur Affinity on Android: the /fa/* API the page uses (same as src/fa.rs on desktop), the saved session, and a WebView
 * window where the person signs in, passes Cloudflare's check, has their watch list read, or watches / unwatches an artist.
 * Passwords and the check stay between the person and the site: only the cookies the site sets are read, then the window closes.
 * The session lives in app-private storage and is never handed to the page, only whether it exists.
 */
final class Fa {
    private Fa() {}

    private static final String WWW = "https://www.furaffinity.net/";
    private static final String PROBE = "JSON.stringify({w:(()=>{const a=[...document.querySelectorAll('#site-content a[href]')].map(a=>a.href);const u=a.find(h=>/\\/unwatch\\//.test(h));const wt=a.find(h=>/\\/watch\\//.test(h)&&!/unwatch/.test(h));return u?{s:1,l:u}:wt?{s:0,l:wt}:{s:-1,l:''}})(),ua:navigator.userAgent,title:document.title,path:location.pathname,host:location.hostname,f:[...document.forms].map((f,i)=>{let a='';try{a=new URL(f.action,location.href).pathname}catch(e){}return {i,a,b:[...f.querySelectorAll('button,input[type=submit]')].map(x=>(x.textContent||x.value||'').trim().slice(0,30)).filter(Boolean)}}).filter(x=>x.b.length&&!/search|logout/i.test(x.a)),next:(()=>{if(!/^\\/controls\\/buddylist/.test(location.pathname))return '';const ok=a=>{const u=new URL(a.href,location.href);return u.hostname==='www.furaffinity.net'&&/^\\/(controls\\/buddylist|watchlist)/.test(u.pathname)&&!/remove|add/.test(u.search)&&u.href!==location.href};const as=[...document.querySelectorAll('#site-content a[href]')].filter(a=>{try{return ok(a)}catch(e){return false}});const a=as.find(a=>a.rel==='next'||/^\\s*(next|older|>|>>|›|»)|next/i.test(a.textContent)&&!/prev|back/i.test(a.textContent))||as.find(a=>/[?&]page=/.test(a.href)&&!/prev/i.test(a.textContent)&&Number((/[?&]page=(\\d+)/.exec(a.href)||[])[1])>Number((/[?&]page=(\\d+)/.exec(location.search)||[,1])[1]));return a?a.href:''})(),names:/^\\/controls\\/buddylist/.test(location.pathname)?[...new Set([...document.querySelectorAll('#site-content a[href*=\"/user/\"]')].map(a=>{const m=/\\/user\\/([^/?#]+)/.exec(a.getAttribute('href')||'');if(!m)return '';let n=m[1];try{n=decodeURIComponent(n)}catch(e){}const f=s=>String(s||'').toLowerCase().replace(/[\\s_~@.\\-]+/g,'');return f(a.textContent)===f(n)?n:''}).filter(Boolean))]:[]})";
    static final int LOGIN = 0, VERIFY = 1, WATCH = 2, ACT = 3;

    private static Activity act;
    private static SharedPreferences prefs;
    private static final Handler UI = new Handler(Looper.getMainLooper());
    private static volatile JSONArray watchNames = null;
    private static volatile JSONObject actResult = null;
    private static Win win;

    static void init(Activity activity) {
        act = activity;
        prefs = activity.getSharedPreferences("fa", Context.MODE_PRIVATE);
        FaNet.fetcher = Fa::browserFetch;
        FaNet.load(prefs.getString("a", ""), prefs.getString("b", ""), prefs.getString("clearance", ""), prefs.getString("ua", ""));
    }

    private static void persist() {
        String[] s = FaNet.snapshot();
        if (prefs != null) prefs.edit().putString("a", s[0]).putString("b", s[1]).putString("clearance", s[2]).putString("ua", s[3]).apply();
    }

    /* ------------------------------------------------------------------ /fa/* */
    private static Net.Resp json(int code, String s) { return new Net.Resp(code, "application/json", s.getBytes(StandardCharsets.UTF_8)); }

    private static String status() {
        return "{\"connected\":" + FaNet.connected() + ",\"cleared\":" + FaNet.cleared() + ",\"ua\":" + FaNet.hasUa() + ",\"gen\":" + FaNet.generation() + "}";
    }

    /** `q` is the page's JSON arguments (the webview gives a handler no request body, so they travel in the address). */
    static Net.Resp handle(String path, String method, String q) {
        boolean post = "POST".equals(method);
        JSONObject args;
        try { args = q == null || q.isEmpty() ? new JSONObject() : new JSONObject(q); } catch (Exception e) { args = new JSONObject(); }
        switch (path) {
            case "/fa/status": return json(200, status());
            case "/fa/log":
                if (post) FaNet.logClear();
                return json(200, post ? "{\"ok\":true}" : FaNet.logJson());
            case "/fa/login": if (post) FaNet.log("sign-in window requested");
                if (post) open(LOGIN, null, false, null); return json(200, "{\"ok\":true}");
            case "/fa/verify": {
                // the check is passed on the page that was blocked (a check can be set on one page and not another), when the app says which
                String at = args.optString("url", "");
                String start = null;
                String host = Net.hostOf(at);
                if (FaNet.isPageHost(host) && at.startsWith("https://")) {
                    String pth = at.substring(at.indexOf(host) + host.length());
                    if (FaNet.pathAllowed(pth)) start = at;
                }
                if (post) FaNet.log("quick-check window requested" + (start != null ? " for " + FaNet.logPath(start) : ""));
                if (post) open(VERIFY, null, false, start);
                return json(200, "{\"ok\":true}");
            }
            case "/fa/show": if (post) showWin(); return json(200, "{\"ok\":true}");
            case "/fa/paste": {
                String a = args.optString("a", "").trim(), b = args.optString("b", "").trim();
                if (!(FaNet.sane(a) && FaNet.sane(b))) return json(400, "{\"error\":\"Those do not look like the two cookie values (a and b).\"}");
                FaNet.setFromWindow(a, b, null, null);
                persist();
                return json(200, status());
            }
            case "/fa/watch":
                if (post) { watchNames = null; open(WATCH, null, false, null); return json(200, "{\"ok\":true}"); }
                { JSONArray n = watchNames; watchNames = null; return json(200, "{\"names\":" + (n == null ? "null" : n.toString()) + "}"); }
            case "/fa/act":
                if (post) {
                    String user = args.optString("user", "").toLowerCase(java.util.Locale.ROOT);
                    if (!validUser(user)) return json(400, "{\"error\":\"bad user\"}");
                    actResult = null;
                    open(ACT, user, args.optBoolean("watch", true), null);
                    return json(200, "{\"ok\":true}");
                }
                { JSONObject r = actResult; actResult = null; return json(200, "{\"result\":" + (r == null ? "null" : r.toString()) + "}"); }
            case "/fa/disconnect":
                if (post) {
                    FaNet.clear(); persist();
                    UI.post(() -> { closeWin(); try { CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush(); } catch (RuntimeException ignored) { } });
                }
                return json(200, status());
            default: return json(404, "{\"error\":\"not found\"}");
        }
    }

    private static boolean validUser(String u) {
        if (u.isEmpty() || u.length() > 40) return false;
        for (int i = 0; i < u.length(); i++) {
            char c = u.charAt(i);
            if (!(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9') && "_.~-".indexOf(c) < 0) return false;
        }
        return true;
    }


    /* ------------------------------------------------------------------ pages, read by a web view */
    private static WebView fw; // the page reader: a web view nobody sees, on the site's own address so its requests are the site's own (UI thread only)
    private static volatile boolean fwReady = false;
    private static volatile String fwResult = null;
    private static volatile CountDownLatch fwLatch = null;
    private static final Object FETCH = new Object();
    // it did not answer: plain requests for a minute, then a fresh reader is tried. Never for good: Cloudflare ties its clearance to the
    // web view that passed the check, so plain requests can meet the check again however often the person passes it
    private static volatile long readerDownUntil = 0;
    private static final long READER_RETRY_MS = 60_000;

    private static void readerDown(String why) {
        readerDownUntil = System.currentTimeMillis() + READER_RETRY_MS;
        FaNet.log(why + ": plain requests for a minute, then a fresh page reader");
        UI.post(Fa::dropReader);
    }

    /** The reader is thrown away and built again on its next use (UI thread only). */
    private static void dropReader() {
        WebView old = fw;
        fw = null;
        fwReady = false;
        if (old == null) return;
        try { if (old.getParent() instanceof ViewGroup) ((ViewGroup) old.getParent()).removeView(old); old.stopLoading(); old.destroy(); } catch (RuntimeException ignored) { }
    }

    /** A check was passed or the person is back from the window: the reader is used again at once. */
    private static void readerUp() {
        if (readerDownUntil == 0) return;
        readerDownUntil = 0;
        FaNet.log("page reader in use again");
    }

    static final class Bridge {
        @JavascriptInterface public void done(String json) {
            fwResult = json;
            CountDownLatch l = fwLatch;
            if (l != null) l.countDown();
        }
    }

    private static void startReader() {
        if (fw != null) return;
        fw = new WebView(act);
        WebSettings s = fw.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        fw.addJavascriptInterface(new Bridge(), "BRF");
        fw.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { fwReady = true; }
        });
        try { // one invisible pixel on screen: an engine that is not on screen may not run its page at all
            fw.setAlpha(0f);
            ViewGroup root = act.findViewById(android.R.id.content);
            if (root != null) root.addView(fw, new ViewGroup.LayoutParams(1, 1));
        } catch (RuntimeException ignored) { }
        fw.loadDataWithBaseURL(WWW, "<!doctype html><title>.</title>", "text/html", "utf-8", null);
    }

    /** The session cookies are in the web view's own store after signing in there; a pasted pair is put there too. */
    private static void syncCookies() {
        try {
            CookieManager cm = CookieManager.getInstance();
            String have = cm.getCookie(WWW);
            String[] s = FaNet.snapshot();
            if (FaNet.sane(s[0]) && FaNet.sane(s[1]) && (have == null || !have.contains("a="))) {
                cm.setCookie(WWW, "a=" + s[0] + "; Domain=.furaffinity.net; Path=/; Secure; HttpOnly");
                cm.setCookie(WWW, "b=" + s[1] + "; Domain=.furaffinity.net; Path=/; Secure; HttpOnly");
            }
        } catch (RuntimeException ignored) { }
    }

    private static void runInReader(String js, int tries) {
        if (fw != null && fwReady) fw.evaluateJavascript(js, null);
        else if (tries < 60) UI.postDelayed(() -> runInReader(js, tries + 1), 100);
        else { CountDownLatch l = fwLatch; if (l != null) l.countDown(); } // the reader never loaded: the caller stops waiting (no answer)
    }

    /** For the log: what the page reader sends, never a value (cookie names and lengths, whether its engine matches the check window's). */
    private static String readerState() {
        try {
            String have = CookieManager.getInstance().getCookie(WWW);
            StringBuilder sb = new StringBuilder("; reader cookies:");
            if (have == null || have.isEmpty()) sb.append(" none");
            else for (String part : have.split(";")) {
                String t = part.trim();
                int eq = t.indexOf('=');
                if (eq > 0) sb.append(' ').append(t, 0, eq).append('(').append(t.length() - eq - 1).append(')');
            }
            String[] s = FaNet.snapshot();
            sb.append("; saved clearance ").append(FaNet.sane(s[2]) ? "ok(" + s[2].length() + ")" : s[2].isEmpty() ? "none" : "rejected(" + s[2].length() + ")");
            String ruaStr = fw != null ? fw.getSettings().getUserAgentString() : "";
            sb.append("; reader UA ").append(ruaStr.equals(s[3]) ? "same as the window's" : s[3].isEmpty() ? "window's unknown" : "differs from the window's");
            return sb.toString();
        } catch (RuntimeException e) { return ""; }
    }

    /** One page, read by the web view that passes Cloudflare's check. Null when that cannot be done (the plain request is used then). */
    static FaNet.Page browserFetch(String target) {
        if (act == null || act.isFinishing() || System.currentTimeMillis() < readerDownUntil) return null;
        synchronized (FETCH) {
            fwResult = null;
            CountDownLatch latch = new CountDownLatch(1);
            fwLatch = latch;
            final String js = "(function(){var u=" + JSONObject.quote(target) + ";fetch(u,{credentials:'include',cache:'no-store',headers:{'Accept':'text/html,application/xhtml+xml'}})"
                + ".then(function(r){return r.text().then(function(t){BRF.done(JSON.stringify({s:r.status,u:r.url,m:r.headers.get('cf-mitigated')||'',x:r.headers.get('cf-ray')||'',t:t}))})})"
                + ".catch(function(e){BRF.done(JSON.stringify({s:0,e:String(e)}))})})()";
            try {
                UI.post(() -> {
                    try { startReader(); syncCookies(); runInReader(js, 0); } catch (RuntimeException e) { readerDown("page reader could not start"); latch.countDown(); }
                });
                if (!latch.await(25, TimeUnit.SECONDS)) { readerDown("page reader gave no answer in 25 s for " + FaNet.logPath(target)); return null; }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return null;
            } finally {
                fwLatch = null;
            }
            String raw = fwResult;
            if (raw == null) { if (System.currentTimeMillis() >= readerDownUntil) readerDown("page reader did not load for " + FaNet.logPath(target)); return null; }
            try {
                JSONObject o = new JSONObject(raw);
                int status = o.optInt("s", 0);
                if (status == 0) { FaNet.log("page reader failed for " + FaNet.logPath(target) + ": " + o.optString("e", "").replaceAll("https?://\\S+", "")); return null; }
                if (status >= 400 || "challenge".equalsIgnoreCase(o.optString("m", ""))) FaNet.log("page reader: " + FaNet.logPath(target) + " answered HTTP " + status + ", cf-mitigated: " + o.optString("m", "none") + ", cf-ray " + o.optString("x", "-").replaceAll("[^A-Za-z0-9-]", "") + readerState());
                return FaNet.fromBrowser(status, o.optString("u", ""), "challenge".equalsIgnoreCase(o.optString("m", "")), o.optString("t", ""));
            } catch (Exception e) {
                return null;
            }
        }
    }

    /* ------------------------------------------------------------------ the window */
    private static void open(int mode, String user, boolean want, String startUrl) {
        UI.post(() -> {
            if (act == null || act.isFinishing()) return;
            closeWin();
            FaNet.log("window opened: " + (mode == ACT ? "watch/unwatch" : mode == WATCH ? "watch list" : mode == LOGIN ? "sign-in" : "quick check"));
            try { win = new Win(mode, user, want, startUrl); } catch (RuntimeException e) { win = null; }
        });
    }

    /** Back closes the Fur Affinity panel first, when it is laid over the app. */
    static boolean back() {
        Win w = win;
        if (w == null || w.overlay == null) return false;
        closeWin();
        return true;
    }

    static void showWin() {
        UI.post(() -> { Win w = win; if (w != null) w.show(); });
    }

    private static void needPrompt(boolean on, String label) {
        try {
            if (act instanceof MainActivity && ((MainActivity) act).web != null) {
                ((MainActivity) act).web.evaluateJavascript("window.__faModal&&window.__faModal(" + (on ? "'need'" : "'none'") + "," + JSONObject.quote(label) + ")", null);
            }
        } catch (RuntimeException ignored) { }
    }

    private static void closeWin() {
        Win w = win;
        win = null;
        if (w != null) w.close();
    }

    /** Names read off the watch list's pages so far, the pages already visited, and whether the site's own watch link was followed. */
    private static final class Win {
        final int mode;
        final String user;
        final boolean want;
        final WebView web;
        /** the panel laid over the app (not a window of its own) */
        android.view.View overlay;
        boolean needAsked;
        final List<String> acc = new ArrayList<>();
        final Set<String> seen = new HashSet<>();
        boolean stepped, finished, confirmed;
        int variant, page = 1;

        String guess(int vr, int pg) { return vr == 1 ? WWW + "controls/buddylist/?page=" + pg : WWW + "controls/buddylist/" + pg + "/"; }

        Win(int mode, String user, boolean want, String startUrl) {
            this.mode = mode; this.user = user; this.want = want;
            web = new WebView(act);
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(web, true);
            web.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView v, String url) { probe(); }
            });
            if (mode != ACT) show();
            String start = mode == ACT ? WWW + "user/" + user + "/" : mode == WATCH ? WWW + "controls/buddylist/" : mode == LOGIN ? WWW + "login/" : startUrl != null ? startUrl : WWW;
            web.loadUrl(start);
            if (mode == ACT) {
                // not finished after 12 s: stuck behind something the person must see, or the hidden page is not loading: ask with the prompt
                UI.postDelayed(() -> { if (win == this && !finished && overlay == null) { FaNet.log("watch still waiting after 12 s: panel opened"); show(); } }, 12_000);
                UI.postDelayed(() -> { if (win == this && !finished) fail("Fur Affinity did not answer in time"); }, 60_000);
            }
        }

        void show() {
            if (overlay != null) return;
            ViewGroup root = act.findViewById(android.R.id.content);
            if (root == null) return;
            hideNeed();
            LinearLayout col = new LinearLayout(act);
            col.setOrientation(LinearLayout.VERTICAL);
            android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
            bg.setColor(0xFF0A1113);
            bg.setCornerRadius(16 * act.getResources().getDisplayMetrics().density);
            col.setBackground(bg);
            col.setClipToOutline(true); // rounded corners
            // Board Roamer's own bar: mono labels on the app's dark ground, a lime mark, a hairline under it
            float dp = act.getResources().getDisplayMetrics().density;
            LinearLayout bar = new LinearLayout(act);
            bar.setOrientation(LinearLayout.HORIZONTAL);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setPadding((int) (14 * dp), 0, 0, 0);
            bar.setBackgroundColor(0xFF0A1113);
            android.view.View mark = new android.view.View(act);
            mark.setBackgroundColor(0xFF9BE84A);
            mark.setRotation(45);
            LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams((int) (8 * dp), (int) (8 * dp));
            mp.rightMargin = (int) (10 * dp);
            bar.addView(mark, mp);
            TextView title = new TextView(act);
            title.setTypeface(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD);
            title.setLetterSpacing(0.05f);
            title.setTextSize(12);
            title.setSingleLine(true);
            String label = mode == WATCH ? "YOUR WATCH LIST" : mode == ACT ? "WATCH" : mode == LOGIN ? "SIGN IN" : "QUICK CHECK";
            android.text.SpannableString sp = new android.text.SpannableString("BOARD ROAMER  /  " + label);
            sp.setSpan(new android.text.style.ForegroundColorSpan(0xFFE6EFE4), 0, 12, 0);
            sp.setSpan(new android.text.style.ForegroundColorSpan(0xFF8FA9A3), 12, sp.length(), 0);
            title.setText(sp);
            TextView close = new TextView(act);
            close.setText("\u2715");
            close.setTextColor(0xFFA9BCB6);
            close.setTextSize(16);
            close.setGravity(Gravity.CENTER);
            close.setContentDescription("Close");
            close.setOnClickListener(v -> closeWin());
            bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            bar.addView(close, new LinearLayout.LayoutParams((int) (56 * dp), (int) (44 * dp)));
            col.addView(bar);
            android.view.View line = new android.view.View(act);
            line.setBackgroundColor(0xFF1F2D30);
            col.addView(line, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, (int) dp)));
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            col.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
            // inside Board Roamer: a dimmed layer over the app with the panel in the middle, the system bars left alone
            FrameLayout layer = new FrameLayout(act);
            layer.setBackgroundColor(0xA0050A0B);
            layer.setClickable(true); // taps on the dim do nothing; the app underneath is not reachable
            int m = (int) (10 * dp);
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            lp.setMargins(m, m * 6, m, m * 2); // clear of the status bar and the app's own bar
            layer.addView(col, lp);
            overlay = layer;
            root.addView(layer, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            web.requestFocus();
        }

        void dropOverlay() {
            try { if (overlay != null && overlay.getParent() instanceof ViewGroup) ((ViewGroup) overlay.getParent()).removeView(overlay); } catch (RuntimeException ignored) { }
            overlay = null;
        }

        /** A Watch / Unwatch that met a check or sign-in asks with a tappable prompt in the app; the panel opens only when it is tapped. */
        void askNeed() {
            if (overlay != null || needAsked) return;
            needAsked = true;
            FaNet.log("the site needs the person: prompt shown in the app");
            needPrompt(true, "WATCH");
        }

        void hideNeed() {
            if (!needAsked) return;
            needAsked = false;
            needPrompt(false, "");
        }

        void close() {
            if (!finished) FaNet.log("window closed before it finished");
            readerUp(); // whatever happened in the window, the next look at the site goes through the reader again
            if (!finished && mode == ACT && actResult == null) fail("Closed before it finished");
            finished = true;
            try { if (overlay != null && overlay.getParent() instanceof ViewGroup) ((ViewGroup) overlay.getParent()).removeView(overlay); } catch (RuntimeException ignored) { }
            overlay = null;
            hideNeed();
            try { web.stopLoading(); web.destroy(); } catch (RuntimeException ignored) { }
            CookieManager.getInstance().flush();
            if (win == this) win = null;
        }

        void fail(String why) {
            if (finished) return;
            JSONObject o = new JSONObject();
            try { o.put("user", user == null ? "" : user).put("watching", !want).put("ok", false).put("error", why); } catch (Exception ignored) { }
            actResult = o;
            finished = true;
            closeWin();
        }

        void succeed() {
            JSONObject o = new JSONObject();
            try { o.put("user", user).put("watching", want).put("ok", true).put("error", ""); } catch (Exception ignored) { }
            actResult = o;
            finished = true;
            closeWin();
        }

        void probe() {
            web.evaluateJavascript(PROBE, raw -> {
                try {
                    Object v = new JSONTokener(raw == null ? "null" : raw).nextValue();
                    if (v instanceof String) info(new JSONObject((String) v));
                } catch (Exception ignored) { }
            });
        }

        void navigateLater(String url) {
            if (!url.startsWith(WWW)) return;
            UI.postDelayed(() -> { if (win == this && !finished) web.loadUrl(url); }, 1100);
        }

        /** What the page said about itself: the port of fa_handle_info in src/main.rs. */
        void info(JSONObject v) {
            if (finished || win != this) return;
            String host = v.optString("host", "");
            if (!host.endsWith("furaffinity.net")) return; // a captcha or sign-in provider: leave it alone
            String ck = CookieManager.getInstance().getCookie(WWW);
            String a = null, b = null, cf = null;
            if (ck != null) for (String part : ck.split(";")) {
                String p = part.trim();
                if (p.startsWith("a=")) a = p.substring(2);
                else if (p.startsWith("b=")) b = p.substring(2);
                else if (p.startsWith("cf_clearance=")) cf = p.substring(13);
            }
            if (cf != null && !FaNet.sane(cf)) FaNet.log("clearance cookie not usable: " + cf.length() + " characters (checked for length and characters only)");
            if (FaNet.setFromWindow(a, b, cf, web.getSettings().getUserAgentString())) persist();
            String title = v.optString("title", "").toLowerCase(java.util.Locale.ROOT);
            boolean checking = title.startsWith("just a moment") || title.contains("attention required");
            String path = v.optString("path", "");
            FaNet.log("window page " + path + ": " + (checking ? "Cloudflare check showing" : "normal page") + "; cookies a:" + (a != null) + " b:" + (b != null) + " cf_clearance:" + (cf != null));
            if (mode == ACT) {
                if (checking || path.startsWith("/login")) { // the person has to deal with this one, and they asked for this Watch: the panel opens at once
                    if (overlay == null) FaNet.log("the site needs the person: panel opened");
                    show();
                    return;
                }
                if (path.startsWith("/watch/") || path.startsWith("/unwatch/")) {
                    // the site's own confirmation page after its Watch link: press its own button, a second after it loaded
                    JSONArray forms = v.optJSONArray("f");
                    int pick = -1, count = forms == null ? 0 : forms.length();
                    StringBuilder sum = new StringBuilder();
                    for (int k = 0; k < count; k++) {
                        JSONObject f = forms.optJSONObject(k);
                        if (f == null) continue;
                        String fa = f.optString("a", "");
                        JSONArray bs = f.optJSONArray("b");
                        sum.append(k > 0 ? "; " : "").append(fa).append(" [");
                        if (bs != null) for (int j = 0; j < bs.length(); j++) sum.append(j > 0 ? " | " : "").append(bs.optString(j));
                        sum.append("]");
                        if (pick < 0 && (fa.startsWith("/watch/") || fa.startsWith("/unwatch/"))) pick = f.optInt("i", -1);
                    }
                    if (pick < 0 && count == 1 && forms.optJSONObject(0) != null) pick = forms.optJSONObject(0).optInt("i", -1);
                    FaNet.log("confirmation page " + path + ": " + count + " form(s): " + sum);
                    if (pick >= 0 && !confirmed) {
                        confirmed = true;
                        final int idx = pick;
                        UI.postDelayed(() -> {
                            if (win != this || finished) return;
                            FaNet.log("pressing the confirmation page's button");
                            web.evaluateJavascript("(()=>{const f=document.forms[" + idx + "];if(!f)return;const b=f.querySelector('button[type=submit],input[type=submit],button:not([type])');if(b)b.click();else f.requestSubmit()})()", null);
                        }, 1100);
                    } else {
                        FaNet.log("no button on the confirmation page that Board Roamer recognises, or it was pressed already: the panel opens for the person");
                        show();
                    }
                    return;
                }
                if (path.replaceAll("/+$", "").equalsIgnoreCase("/user/" + user)) {
                    if (overlay != null) dropOverlay(); // the person got through the check: the panel closes and the Watch carries on unseen
                    hideNeed();
                    JSONObject w = v.optJSONObject("w");
                    int state = w == null ? -1 : w.optInt("s", -1);
                    String link = w == null ? "" : w.optString("l", "");
                    if (state < 0) fail("Sign in to Fur Affinity first");
                    else if ((state == 1) == want) succeed();
                    else if (!stepped && (link.contains("/watch/") || link.contains("/unwatch/"))) { stepped = true; navigateLater(link); }
                    else fail("Fur Affinity did not change the watch");
                }
                return;
            }
            if (mode == WATCH) {
                JSONArray names = v.optJSONArray("names");
                boolean onList = path.startsWith("/controls/buddylist");
                if (onList && ((names != null && names.length() > 0) || !acc.isEmpty())) {
                    int before = acc.size();
                    if (names != null) for (int i = 0; i < names.length(); i++) { String n = names.optString(i); if (!n.isEmpty() && !acc.contains(n)) acc.add(n); }
                    boolean grew = acc.size() > before;
                    String next = v.optString("next", "");
                    // more pages, one request a second: the page's own next link, else the usual address forms (?page=2, then /2/) in turn
                    String go = null;
                    if (seen.size() < 100) {
                        if (grew && !next.isEmpty() && seen.add(next)) { variant = 0; go = next; }
                        else if (grew && next.isEmpty() && variant == 0 && acc.size() >= 20) { variant = 1; page = 2; go = guess(1, 2); }
                        else if (grew && variant > 0) { page++; go = guess(variant, page); }
                        else if (!grew && variant == 1 && page == 2) { variant = 2; page = 2; go = guess(2, 2); }
                    }
                    if (go != null) { seen.add(go); navigateLater(go); }
                    else finishWatch();
                } else if (!checking && !path.startsWith("/login") && !onList && FaNet.connected() && !stepped) {
                    stepped = true; // signed in but on some other page (just after signing in): go to the watch list once
                    web.loadUrl(WWW + "controls/buddylist/");
                }
                return;
            }
            // the check is passed once a page of the site itself shows: Cloudflare does not always hand out a new clearance cookie
            // (it may still have a good one, or let the window through without one), so the cookie is not waited for
            boolean done = mode == LOGIN ? FaNet.connected() && !path.startsWith("/login") : !checking && !path.startsWith("/cdn-cgi/");
            FaNet.log(done ? "window finished and closed by itself" : "window stays open (" + (checking ? "still on the check" : mode == LOGIN ? "not signed in yet" : "still on Cloudflare's own pages") + ")");
            if (done) {
                if (mode == VERIFY) { readerUp(); FaNet.passed(cf != null); } // the app is told now, so it does not wait to look again
                finished = true; closeWin();
            }
        }

        void finishWatch() {
            JSONArray out = new JSONArray();
            Set<String> uniq = new HashSet<>();
            for (String n : acc) {
                String l = n.toLowerCase(java.util.Locale.ROOT);
                if (l.length() <= 40 && validUser(l) && uniq.add(l) && out.length() < 5000) out.put(l);
            }
            watchNames = out;
            finished = true;
            closeWin();
        }
    }
}
