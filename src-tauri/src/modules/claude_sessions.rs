//! Claude Code's own sessions on this machine (`~/.claude/projects`): the
//! ones started in a terminal or another app, to continue them in Gear. The
//! files can be hundreds of megabytes, so listing reads
//! only their ends and a conversation only its last part.

use serde::Serialize;
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub(super) const HEAD: u64 = 256 * 1024;
const TAIL: u64 = 128 * 1024;
/// How much of the end of a session is read for its conversation.
pub(super) const TALK: u64 = 32 * 1024 * 1024;
const MAX_TURNS: usize = 400;

pub(super) fn projects_dir() -> Option<PathBuf> {
    let base = std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude")))?;
    Some(base.join("projects"))
}

pub(super) struct Found {
    pub path: PathBuf,
    pub modified: SystemTime,
    pub size: u64,
}

pub(super) fn files_in(root: &Path) -> Vec<Found> {
    let mut out = Vec::new();
    for project in std::fs::read_dir(root).into_iter().flatten().flatten() {
        for f in std::fs::read_dir(project.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let path = f.path();
            if path.extension().is_none_or(|e| e != "jsonl") {
                continue;
            }
            if let Ok(meta) = f.metadata() {
                let modified = meta.modified().unwrap_or(UNIX_EPOCH);
                out.push(Found {
                    path,
                    modified,
                    size: meta.len(),
                });
            }
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.modified));
    out
}

pub(super) fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// `len` bytes from `from`, as text; a cut first or last line just won't parse.
pub(super) fn part(path: &Path, from: u64, len: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    f.seek(SeekFrom::Start(from)).ok()?;
    let mut buf = Vec::new();
    f.take(len).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn text_of(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| p["type"] == "text")
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n\n"),
        _ => String::new(),
    }
}

/// What the user wrote, without what the app put around it.
fn user_text(line: &Value) -> Option<String> {
    if line["isMeta"] == true || line["isSidechain"] == true || line["isCompactSummary"] == true {
        return None;
    }
    let mut text = text_of(&line["message"]["content"]);
    for tag in [
        "system-reminder",
        "local-command-stdout",
        "local-command-caveat",
    ] {
        let (open, close) = (format!("<{tag}>"), format!("</{tag}>"));
        while let Some(a) = text.find(&open) {
            let end = text[a..]
                .find(&close)
                .map_or(text.len(), |b| a + b + close.len());
            text.replace_range(a..end, "");
        }
    }
    let text = text.trim();
    // Slash commands and events are wrapped in tags of their own.
    (!text.is_empty() && !text.starts_with('<')).then(|| text.to_string())
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub(super) id: String,
    pub(super) title: String,
    pub(super) cwd: String,
    pub(super) modified: u64,
    /// Started in the Claude desktop app's Code tab, not a terminal.
    pub(super) desktop: bool,
}

fn info(f: &Found) -> Option<SessionInfo> {
    let id = f.path.file_stem()?.to_str()?.to_string();
    let head = part(&f.path, 0, HEAD)?;
    let (mut cwd, mut first, mut title) = (None, None, None);
    let mut desktop = false;
    for l in head.lines() {
        let Ok(v) = serde_json::from_str::<Value>(l) else {
            continue;
        };
        if let Some(e) = v["entrypoint"].as_str() {
            // Started by a program (Gear's own chats included), not by a person.
            if e.starts_with("sdk") {
                return None;
            }
            desktop |= e.starts_with("claude-desktop");
        }
        if let Some(t) = v["customTitle"].as_str().or(v["aiTitle"].as_str()) {
            title = Some(t.to_string());
        }
        if cwd.is_none() {
            cwd = v["cwd"].as_str().map(str::to_string);
        }
        if first.is_none() && v["type"] == "user" {
            first = user_text(&v);
        }
    }
    let mut last = None;
    if f.size > HEAD {
        let tail = part(&f.path, f.size.saturating_sub(TAIL), TAIL)?;
        for l in tail.lines() {
            // Cheap test first: most lines are long and none of these.
            if !l.contains("Title\"") && !l.contains("\"lastPrompt\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(l) else {
                continue;
            };
            if let Some(t) = v["customTitle"].as_str().or(v["aiTitle"].as_str()) {
                title = Some(t.to_string());
            }
            if let Some(t) = v["lastPrompt"].as_str() {
                last = Some(t.to_string());
            }
        }
    }
    let title = title.or(first).or(last)?;
    let line = title.lines().find(|l| !l.trim().is_empty())?.trim();
    Some(SessionInfo {
        id,
        title: line.chars().take(100).collect(),
        cwd: cwd?,
        modified: millis(f.modified),
        desktop,
    })
}

#[tauri::command]
pub async fn claude_sessions_list(limit: usize) -> Result<Vec<SessionInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        projects_dir().map_or_else(Vec::new, |d| {
            files_in(&d)
                .iter()
                .filter_map(info)
                .take(limit.min(500))
                .collect()
        })
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Turn {
    pub(super) who: &'static str,
    pub(super) text: String,
}

#[derive(Serialize, Debug)]
pub struct Talk {
    pub(super) turns: Vec<Turn>,
    /// Earlier turns exist that aren't here.
    cut: bool,
}

impl Talk {
    pub(super) fn last_of(mut turns: Vec<Turn>, cut: bool) -> Self {
        let extra = turns.len().saturating_sub(MAX_TURNS);
        turns.drain(..extra);
        Self {
            turns,
            cut: extra > 0 || cut,
        }
    }
}

/// What the AI says in several pieces is one turn.
pub(super) fn push_turn(turns: &mut Vec<Turn>, who: &'static str, text: &str) {
    match turns.last_mut() {
        Some(t) if who == "ai" && t.who == "ai" => {
            t.text.push_str("\n\n");
            t.text.push_str(text);
        }
        _ => turns.push(Turn {
            who,
            text: text.to_string(),
        }),
    }
}

fn talk(path: &Path) -> Result<Talk, String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    let text = part(path, size.saturating_sub(TALK), TALK).ok_or("can't read the session")?;
    let mut turns: Vec<Turn> = Vec::new();
    for l in text.lines() {
        let assistant = l.contains("\"type\":\"assistant\"");
        if !assistant && !l.contains("\"type\":\"user\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(l) else {
            continue;
        };
        if v["type"] == "user" {
            if let Some(text) = user_text(&v) {
                push_turn(&mut turns, "you", &text);
            }
        } else if v["type"] == "assistant" && v["isSidechain"] != true {
            let text = text_of(&v["message"]["content"]);
            if !text.trim().is_empty() {
                push_turn(&mut turns, "ai", text.trim());
            }
        }
    }
    Ok(Talk::last_of(turns, size > TALK))
}

/// The file of session `id` under `root`.
fn session_file(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("not a session id".into());
    }
    std::fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|p| p.path().join(format!("{id}.jsonl")))
        .find(|p| p.is_file())
        .ok_or_else(|| "that session is gone".into())
}

#[tauri::command]
pub async fn claude_session_read(id: String) -> Result<Talk, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = projects_dir().ok_or("no home folder")?;
        talk(&session_file(&dir, &id)?)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes session `id` under `root` with what it keeps beside it, only when
/// a program started it: never a session a person had in a terminal.
fn forget(root: &Path, id: &str) -> Result<(), String> {
    let path = session_file(root, id)?;
    let head = part(&path, 0, HEAD).ok_or("can't read the session")?;
    let by_program = head
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .find_map(|v| v["entrypoint"].as_str().map(|e| e.starts_with("sdk")));
    if by_program != Some(true) {
        return Err("not a session Gear started".into());
    }
    std::fs::remove_file(&path).map_err(|e| e.to_string())?;
    let beside = path.with_extension("");
    if beside.is_dir() {
        let _ = std::fs::remove_dir_all(beside);
    }
    Ok(())
}

/// Drops a session Gear made only for a moment (a question asked on the side).
#[tauri::command]
pub async fn claude_session_forget(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        forget(&projects_dir().ok_or("no home folder")?, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(name: &str, lines: &[&str]) -> (PathBuf, Found) {
        let dir = std::env::temp_dir().join(format!("gear-claude-{}-{name}", std::process::id()));
        std::fs::create_dir_all(dir.join("proj")).unwrap();
        let path = dir.join("proj").join(format!("{name}.jsonl"));
        std::fs::write(&path, lines.join("\n")).unwrap();
        let found = files_in(&dir).remove(0);
        (dir, found)
    }

    const USER: &str = r#"{"type":"user","entrypoint":"cli","cwd":"C:\\w\\app","message":{"role":"user","content":"Fix the login\nplease<system-reminder>x</system-reminder>"}}"#;

    #[test]
    fn lists_sessions_people_started() {
        let (dir, f) = session("a", &[r#"{"type":"mode"}"#, USER]);
        let i = info(&f).unwrap();
        assert_eq!(
            (i.title.as_str(), i.cwd.as_str(), i.id.as_str()),
            ("Fix the login", "C:\\w\\app", "a")
        );
        std::fs::remove_dir_all(dir).unwrap();

        let titled = r#"{"type":"custom-title","customTitle":"Login work"}"#;
        let (dir, f) = session("b", &[USER, titled]);
        assert_eq!(info(&f).unwrap().title, "Login work");
        std::fs::remove_dir_all(dir).unwrap();

        let sdk = USER.replace("\"cli\"", "\"sdk-ts\"");
        let (dir, f) = session("c", &[&sdk]);
        assert_eq!(info(&f), None);
        std::fs::remove_dir_all(dir).unwrap();

        let app = USER.replace("\"cli\"", "\"claude-desktop\"");
        let (dir, f) = session("g", &[&app]);
        assert!(info(&f).unwrap().desktop);
        std::fs::remove_dir_all(dir).unwrap();
        let (dir, f) = session("h", &[USER]);
        assert!(!info(&f).unwrap().desktop);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_the_conversation_without_its_machinery() {
        let (dir, f) = session(
            "d",
            &[
                USER,
                r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":"Looking."}]}}"#,
                r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"file"}]}}"#,
                r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"meta"}}"#,
                r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Done."}]}}"#,
                r#"{"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":[{"type":"text","text":"sub"}]}}"#,
            ],
        );
        let t = talk(&f.path).unwrap();
        let said: Vec<_> = t.turns.iter().map(|t| (t.who, t.text.as_str())).collect();
        assert_eq!(
            said,
            [
                ("you", "Fix the login\nplease"),
                ("ai", "Looking.\n\nDone.")
            ]
        );
        assert!(!t.cut);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn forgets_only_sessions_a_program_started() {
        let sdk = USER.replace("\"cli\"", "\"sdk-ts\"");
        let (dir, f) = session("e", &[r#"{"type":"mode"}"#, &sdk]);
        std::fs::create_dir_all(f.path.with_extension("").join("subagents")).unwrap();
        forget(&dir, "e").unwrap();
        assert!(!f.path.exists() && !f.path.with_extension("").exists());
        assert_eq!(forget(&dir, "e"), Err("that session is gone".into()));
        assert_eq!(forget(&dir, "../e"), Err("not a session id".into()));
        std::fs::remove_dir_all(dir).unwrap();

        let (dir, f) = session("f", &[USER]);
        assert_eq!(forget(&dir, "f"), Err("not a session Gear started".into()));
        assert!(f.path.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
