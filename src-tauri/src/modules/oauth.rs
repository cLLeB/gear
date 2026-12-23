//! The last step of signing in to an MCP server: the browser is sent back to
//! an address on this computer, and what it brings is handed to the frontend.
//! Listens on loopback only, for one answer, and then stops.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const PATH: &str = "/callback";
const MAX_REQUEST: usize = 32 * 1024;

static WAITING: Mutex<Option<HashMap<String, Arc<AtomicBool>>>> = Mutex::new(None);

/// The query of a `GET /callback?…` request line.
pub(crate) fn callback_query(request: &str) -> Option<String> {
    let mut words = request.lines().next()?.split(' ');
    if words.next()? != "GET" {
        return None;
    }
    let target = words.next()?;
    let (path, query) = target.split_once('?')?;
    (path == PATH && !query.is_empty()).then(|| query.to_string())
}

fn answer(stream: &mut TcpStream, status: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

fn read_request(stream: &mut TcpStream) -> Option<String> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    while buf.len() < MAX_REQUEST {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    String::from_utf8(buf).ok()
}

/// Waits for the one request that carries an answer; others get a 404.
pub(crate) fn wait_for_callback(
    listener: &TcpListener,
    stop: &AtomicBool,
    limit: Duration,
) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let until = Instant::now() + limit;
    while Instant::now() < until {
        if stop.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let query = read_request(&mut stream).and_then(|r| callback_query(&r));
                match query {
                    Some(q) => {
                        answer(
                            &mut stream,
                            "200 OK",
                            "<!doctype html><meta charset=utf-8><title>Gear</title><body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh\"><p>Done. You can close this page and go back to Gear.</p>",
                        );
                        return Ok(q);
                    }
                    None => answer(&mut stream, "404 Not Found", "Not found"),
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("nobody came back from the sign-in page in time".into())
}

/// Listens on `port` (0: any free one), says which it got, and returns the
/// query the browser came back with.
#[tauri::command]
pub async fn oauth_callback(
    id: String,
    port: u16,
    on_ready: tauri::ipc::Channel<u16>,
) -> Result<String, String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .map_err(|e| format!("port {port} can't be used for the sign-in: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let stop = Arc::new(AtomicBool::new(false));
    if let Ok(mut w) = WAITING.lock() {
        w.get_or_insert_with(HashMap::new)
            .insert(id.clone(), stop.clone());
    }
    on_ready.send(port).map_err(|e| e.to_string())?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        wait_for_callback(&listener, &stop, Duration::from_secs(300))
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Ok(mut w) = WAITING.lock() {
        if let Some(m) = w.as_mut() {
            m.remove(&id);
        }
    }
    result
}

#[tauri::command]
pub fn oauth_cancel(id: String) {
    if let Ok(w) = WAITING.lock() {
        if let Some(stop) = w.as_ref().and_then(|m| m.get(&id)) {
            stop.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_callback_counts() {
        assert_eq!(
            callback_query("GET /callback?code=a&state=b HTTP/1.1\r\nHost: x\r\n\r\n").as_deref(),
            Some("code=a&state=b")
        );
        for bad in [
            "GET /favicon.ico HTTP/1.1",
            "GET /callback HTTP/1.1",
            "GET /callback? HTTP/1.1",
            "POST /callback?code=a HTTP/1.1",
            "GET /callbacks?code=a HTTP/1.1",
            "",
        ] {
            assert_eq!(callback_query(bad), None, "{bad}");
        }
    }

    #[test]
    fn waits_past_other_requests_and_can_be_stopped() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let ask = move |target: &str| {
            let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            write!(s, "GET {target} HTTP/1.1\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        let browser =
            std::thread::spawn(move || (ask("/favicon.ico"), ask("/callback?code=1&state=2")));
        let got = wait_for_callback(&listener, &AtomicBool::new(false), Duration::from_secs(10));
        assert_eq!(got.as_deref(), Ok("code=1&state=2"));
        let (icon, done) = browser.join().unwrap();
        assert!(icon.starts_with("HTTP/1.1 404"));
        assert!(done.contains("go back to Gear"));
        assert!(
            wait_for_callback(&listener, &AtomicBool::new(true), Duration::from_secs(10)).is_err()
        );
    }
}
