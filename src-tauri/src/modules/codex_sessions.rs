//! Codex's own sessions on this machine (`~/.codex/sessions/2026/01/31/
//! rollout-….jsonl`), to continue them in Gear, as `claude_sessions` does for
//! Claude Code.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use super::claude_sessions::{millis, part, push_turn, Found, SessionInfo, Talk, Turn, HEAD, TALK};

/// Files that are looked at, newest first; years of them would take long.
const MAX_FILES: usize = 500;

fn sessions_dir() -> Option<PathBuf> {
    let base = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|h| h.join(".codex")))?;
    Some(base.join("sessions"))
}

/// Folders and files, names from last to first: they start with dates.
fn newest_names(dir: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .collect();
    out.sort_by(|a, b| b.cmp(a));
    out
}

fn files_in(root: &Path) -> Vec<Found> {
    let mut out = Vec::new();
    'all: for year in newest_names(root) {
        for month in newest_names(&year) {
            for day in newest_names(&month) {
                for path in newest_names(&day) {
                    if path.extension().is_none_or(|e| e != "jsonl") {
                        continue;
                    }
                    let Ok(meta) = path.metadata() else { continue };
                    out.push(Found {
                        modified: meta.modified().unwrap_or(UNIX_EPOCH),
                        size: meta.len(),
                        path,
                    });
                    if out.len() >= MAX_FILES {
                        break 'all;
                    }
                }
            }
        }
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.modified));
    out
}

/// "rollout-2026-01-31T10-00-00-<uuid>": the last five groups are the id.
fn id_of(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_str()?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    (id.matches('-').count() == 4).then(|| id.to_string())
}

fn said<'a>(v: &'a Value, kind: &str) -> Option<&'a str> {
    let p = &v["payload"];
    (v["type"] == "event_msg" && p["type"] == kind)
        .then(|| p["message"].as_str())
        .flatten()
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

fn info(f: &Found) -> Option<SessionInfo> {
    let head = part(&f.path, 0, HEAD)?;
    let (mut cwd, mut first) = (None, None);
    for l in head.lines() {
        // The first line holds Codex's whole instructions and can be cut.
        let Ok(v) = serde_json::from_str::<Value>(l) else {
            continue;
        };
        if v["type"] == "session_meta" {
            let source = &v["payload"]["source"];
            // Helpers, scripts and other programs, not a person.
            if source.is_object() || source == "exec" || source == "mcp" {
                return None;
            }
            cwd = v["payload"]["cwd"].as_str().map(str::to_string);
        }
        first = first.or_else(|| said(&v, "user_message").map(str::to_string));
        if cwd.is_some() && first.is_some() {
            break;
        }
    }
    let title = first?;
    let line = title.lines().find(|l| !l.trim().is_empty())?.trim();
    Some(SessionInfo {
        id: id_of(&f.path)?,
        title: line.chars().take(100).collect(),
        cwd: cwd?,
        modified: millis(f.modified),
        desktop: false,
    })
}

fn talk(path: &Path) -> Result<Talk, String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    let text = part(path, size.saturating_sub(TALK), TALK).ok_or("can't read the session")?;
    let mut turns: Vec<Turn> = Vec::new();
    for l in text.lines() {
        if !l.contains("\"user_message\"") && !l.contains("\"agent_message\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(l) else {
            continue;
        };
        if let Some(t) = said(&v, "user_message") {
            push_turn(&mut turns, "you", t);
        } else if let Some(t) = said(&v, "agent_message") {
            push_turn(&mut turns, "ai", t);
        }
    }
    Ok(Talk::last_of(turns, size > TALK))
}

#[tauri::command]
pub async fn codex_sessions_list(limit: usize) -> Result<Vec<SessionInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sessions_dir().map_or_else(Vec::new, |d| {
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

#[tauri::command]
pub async fn codex_session_read(id: String) -> Result<Talk, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = sessions_dir().ok_or("no home folder")?;
        let f = files_in(&dir)
            .into_iter()
            .find(|f| id_of(&f.path).as_deref() == Some(&id))
            .ok_or("that session is gone")?;
        talk(&f.path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0199a213-81c0-7800-8aa1-bbab2a035a53";

    fn write(root: &Path, day: &str, id: &str, source: &str) {
        let dir = root.join("2026/01").join(day);
        std::fs::create_dir_all(&dir).unwrap();
        let lines = [
            format!(
                r#"{{"timestamp":"t","type":"session_meta","payload":{{"id":"{id}","cwd":"/w/app","source":{source}}}}}"#
            ),
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>x"}]}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"user_message","message":"Fix the login\nplease"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"Looking."}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"token_count"}}"#.into(),
            r#"{"type":"event_msg","payload":{"type":"agent_message","message":"Done."}}"#.into(),
        ];
        let name = format!("rollout-2026-01-{day}T10-00-00-{id}.jsonl");
        std::fs::write(dir.join(name), lines.join("\n")).unwrap();
    }

    #[test]
    fn lists_and_reads_sessions_people_started() {
        let root = std::env::temp_dir().join(format!("gear-codex-{}", std::process::id()));
        write(&root, "30", ID, "\"cli\"");
        write(&root, "31", &ID.replace("0199", "0200"), "\"exec\"");
        let found = files_in(&root);
        assert_eq!(found.len(), 2);
        let list: Vec<_> = found.iter().filter_map(info).collect();
        assert_eq!(list.len(), 1);
        assert_eq!(
            (
                list[0].id.as_str(),
                list[0].title.as_str(),
                list[0].cwd.as_str()
            ),
            (ID, "Fix the login", "/w/app")
        );
        let f = found.iter().find(|f| id_of(&f.path).as_deref() == Some(ID));
        let t = talk(&f.unwrap().path).unwrap();
        let said: Vec<_> = t.turns.iter().map(|t| (t.who, t.text.as_str())).collect();
        assert_eq!(
            said,
            [
                ("you", "Fix the login\nplease"),
                ("ai", "Looking.\n\nDone.")
            ]
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
