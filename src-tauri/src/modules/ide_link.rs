//! Claude Code's IDE link, so `claude` running in Gear's terminal gets Gear's
//! IDE tools (diagnostics, the selection, the debugger, the browser pane…), as
//! it does inside VS Code or JetBrains.
//!
//! Gear listens for WebSockets on 127.0.0.1 (subprotocol `mcp`), writes
//! `~/.claude/ide/<port>.lock` naming the port, its folders and a token that
//! each connection must send, and gives its terminals `CLAUDE_CODE_SSE_PORT`
//! so Claude Code started there connects by itself. The MCP messages are
//! answered by the frontend, which holds the tools (src/modules/ai/acp/ideServer.ts).

use std::collections::HashMap;
use std::io::ErrorKind;
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::{HeaderValue, StatusCode};
use tungstenite::{Error as WsError, Message};

/// What reaches the frontend.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum IdeEvent {
    Message { conn: u64, text: String },
    Closed { conn: u64 },
}

const AUTH_HEADER: &str = "x-claude-code-ide-authorization";

/// The port terminals are told about; 0 until the link is up.
static PORT: AtomicU16 = AtomicU16::new(0);
static CONNS: AtomicU64 = AtomicU64::new(0);

/// The port to put in a new terminal's environment, if the link is up.
pub fn terminal_port() -> Option<u16> {
    match PORT.load(Ordering::Relaxed) {
        0 => None,
        p => Some(p),
    }
}

type Senders = Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>;
type Events = Arc<Mutex<Channel<IdeEvent>>>;

struct Running {
    port: u16,
    token: String,
    lock: PathBuf,
    senders: Senders,
    events: Events,
}

#[derive(Default)]
pub struct IdeLink(Mutex<Option<Running>>);

fn lock_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".claude").join("ide"))
}

fn write_lock(path: &PathBuf, token: &str, folders: &[String]) -> std::io::Result<()> {
    let body = serde_json::json!({
        "pid": std::process::id(),
        "workspaceFolders": folders,
        "ideName": "Gear",
        "transport": "ws",
        "runningInWindows": cfg!(windows),
        "authToken": token,
    });
    std::fs::write(path, body.to_string())
}

fn new_token() -> String {
    let mut b = [0u8; 24];
    let _ = getrandom::fill(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Starts the link (or updates its folders and listener when it runs) and returns its port.
/// Does nothing without Claude Code installed (no ~/.claude).
#[tauri::command]
pub fn ide_link_start(
    state: State<'_, IdeLink>,
    folders: Vec<String>,
    on_event: Channel<IdeEvent>,
) -> Result<u16, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(r) = guard.as_ref() {
        // A reload of the page: the new page answers from now on.
        *r.events.lock().map_err(|e| e.to_string())? = on_event;
        write_lock(&r.lock, &r.token, &folders).map_err(|e| e.to_string())?;
        return Ok(r.port);
    }
    let dir = lock_dir().ok_or("no home folder")?;
    if !dir.parent().is_some_and(|d| d.is_dir()) {
        return Err("Claude Code isn't installed".into());
    }
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = new_token();
    let lock = dir.join(format!("{port}.lock"));
    write_lock(&lock, &token, &folders).map_err(|e| e.to_string())?;
    let senders: Senders = Arc::default();
    let events: Events = Arc::new(Mutex::new(on_event));
    {
        let (senders, events, token) = (Arc::clone(&senders), Arc::clone(&events), token.clone());
        std::thread::Builder::new()
            .name("gear-ide-link".into())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    let (senders, events, token) =
                        (Arc::clone(&senders), Arc::clone(&events), token.clone());
                    let _ = std::thread::Builder::new()
                        .name("gear-ide-conn".into())
                        .spawn(move || serve(stream, &token, &senders, &events));
                }
            })
            .map_err(|e| e.to_string())?;
    }
    PORT.store(port, Ordering::Relaxed);
    log::info!("ide link listening on 127.0.0.1:{port}");
    *guard = Some(Running {
        port,
        token,
        lock,
        senders,
        events,
    });
    Ok(port)
}

/// One connection: checks the token, then passes messages both ways.
// tungstenite's handshake callback has to return its own (large) ErrorResponse.
#[allow(clippy::result_large_err)]
fn serve(stream: TcpStream, token: &str, senders: &Senders, events: &Events) {
    let check = |req: &Request, mut res: Response| -> Result<Response, ErrorResponse> {
        let sent = req.headers().get(AUTH_HEADER).and_then(|v| v.to_str().ok());
        if sent != Some(token) {
            let mut e = ErrorResponse::new(Some("bad token".into()));
            *e.status_mut() = StatusCode::UNAUTHORIZED;
            return Err(e);
        }
        let wants_mcp = req
            .headers()
            .get("sec-websocket-protocol")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|p| p.split(',').any(|s| s.trim() == "mcp"));
        if wants_mcp {
            res.headers_mut()
                .insert("sec-websocket-protocol", HeaderValue::from_static("mcp"));
        }
        Ok(res)
    };
    let Ok(mut ws) = tungstenite::accept_hdr(stream, check) else {
        return;
    };
    // Short reads, so replies from the frontend go out between them.
    let _ = ws
        .get_ref()
        .set_read_timeout(Some(Duration::from_millis(40)));
    let conn = CONNS.fetch_add(1, Ordering::Relaxed) + 1;
    let (tx, rx) = mpsc::channel::<String>();
    if let Ok(mut s) = senders.lock() {
        s.insert(conn, tx);
    }
    let emit = |e: IdeEvent| {
        if let Ok(ch) = events.lock() {
            let _ = ch.send(e);
        }
    };
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => emit(IdeEvent::Message {
                conn,
                text: t.to_string(),
            }),
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(WsError::Io(e))
                if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
        let mut sent = false;
        while let Ok(text) = rx.try_recv() {
            if ws.write(Message::text(text)).is_err() {
                break;
            }
            sent = true;
        }
        if sent && ws.flush().is_err() {
            break;
        }
    }
    if let Ok(mut s) = senders.lock() {
        s.remove(&conn);
    }
    emit(IdeEvent::Closed { conn });
}

/// A reply (or a notification) to one connection.
#[tauri::command]
pub fn ide_link_send(state: State<'_, IdeLink>, conn: u64, text: String) -> Result<(), String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let r = guard.as_ref().ok_or("the IDE link isn't running")?;
    let senders = r.senders.lock().map_err(|e| e.to_string())?;
    senders
        .get(&conn)
        .ok_or("that connection has closed")?
        .send(text)
        .map_err(|e| e.to_string())
}

/// A notification to every connected Claude Code (e.g. the selection changed).
#[tauri::command]
pub fn ide_link_broadcast(state: State<'_, IdeLink>, text: String) -> Result<usize, String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    let Some(r) = guard.as_ref() else {
        return Ok(0);
    };
    let senders = r.senders.lock().map_err(|e| e.to_string())?;
    Ok(senders
        .values()
        .filter(|s| s.send(text.clone()).is_ok())
        .count())
}

/// Removes the lock file, so Claude Code stops offering Gear. Called when Gear exits.
pub fn shutdown(state: &IdeLink) {
    if let Ok(mut g) = state.0.lock() {
        if let Some(r) = g.take() {
            let _ = std::fs::remove_file(&r.lock);
        }
    }
    PORT.store(0, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_long_and_differ() {
        let (a, b) = (new_token(), new_token());
        assert_eq!(a.len(), 48);
        assert_ne!(a, b);
    }

    #[test]
    fn the_lock_file_says_what_claude_code_reads() {
        let path = std::env::temp_dir().join(format!("gear-ide-test-{}.lock", std::process::id()));
        write_lock(&path, "t0k", &["C:/w".into()]).unwrap();
        let v: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(v["transport"], "ws");
        assert_eq!(v["authToken"], "t0k");
        assert_eq!(v["ideName"], "Gear");
        assert_eq!(v["workspaceFolders"][0], "C:/w");
        assert_eq!(v["pid"], std::process::id());
    }
}
