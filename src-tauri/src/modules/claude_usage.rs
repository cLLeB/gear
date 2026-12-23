//! Tokens Claude Code has used on this machine, by hour and model, from the
//! logs of its sessions. They add up to gigabytes, so each file is streamed
//! once and read again only when it changes.

use super::claude_sessions::{files_in, projects_dir};
use memchr::memmem;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// One reply's tokens. Resumed sessions repeat earlier replies in their own
/// file, so each carries what identifies it.
#[derive(Clone)]
struct Reply {
    key: u64,
    /// `2026-12-23T14`, UTC.
    hour: String,
    model: String,
    input: u64,
    written: u64,
    cached: u64,
    output: u64,
}

fn replies(path: &Path) -> Vec<Reply> {
    let Ok(f) = File::open(path) else {
        return Vec::new();
    };
    let mut reader = BufReader::with_capacity(1 << 20, f);
    // A streamed reply is written in pieces with growing counts: the last holds.
    let mut found: HashMap<u64, Reply> = HashMap::new();
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        // Tool results are the bulk of a file and can't be replies.
        let start = &line[..line.len().min(600)];
        if memmem::find(start, b"\"role\":\"assistant\"").is_none()
            && memmem::find(start, b"\"type\":\"assistant\"").is_none()
        {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        let (m, u) = (&v["message"], &v["message"]["usage"]);
        let (Some(model), Some(at)) = (m["model"].as_str(), v["timestamp"].as_str()) else {
            continue;
        };
        if v["type"] != "assistant" || !u.is_object() || model.starts_with('<') || at.len() < 13 {
            continue;
        }
        let mut h = DefaultHasher::new();
        (m["id"].as_str(), v["requestId"].as_str()).hash(&mut h);
        let n = |k: &str| u[k].as_u64().unwrap_or(0);
        let key = h.finish();
        found.insert(
            key,
            Reply {
                key,
                hour: at.chars().take(13).collect(),
                model: model.to_string(),
                input: n("input_tokens"),
                written: n("cache_creation_input_tokens"),
                cached: n("cache_read_input_tokens"),
                output: n("output_tokens"),
            },
        );
    }
    found.into_values().collect()
}

#[derive(Serialize, Debug, Default, Clone, PartialEq)]
pub struct UsageRow {
    hour: String,
    model: String,
    input: u64,
    written: u64,
    cached: u64,
    output: u64,
    replies: u64,
}

fn sum<'a>(all: impl Iterator<Item = &'a Reply>) -> Vec<UsageRow> {
    let mut seen = HashSet::new();
    let mut rows: HashMap<(String, String), UsageRow> = HashMap::new();
    for r in all {
        if !seen.insert(r.key) {
            continue;
        }
        let row = rows
            .entry((r.hour.clone(), r.model.clone()))
            .or_insert_with(|| UsageRow {
                hour: r.hour.clone(),
                model: r.model.clone(),
                ..Default::default()
            });
        row.input += r.input;
        row.written += r.written;
        row.cached += r.cached;
        row.output += r.output;
        row.replies += 1;
    }
    let mut rows: Vec<_> = rows.into_values().collect();
    rows.sort_by(|a, b| (&a.hour, &a.model).cmp(&(&b.hour, &b.model)));
    rows
}

type Known = HashMap<PathBuf, (SystemTime, u64, Vec<Reply>)>;
static KNOWN: LazyLock<Mutex<Known>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Tokens by hour and model over the last `days`, from every session.
#[tauri::command]
pub async fn claude_usage(days: u64) -> Result<Vec<UsageRow>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(dir) = projects_dir() else {
            return Vec::new();
        };
        let since = SystemTime::now()
            .checked_sub(Duration::from_secs(days.min(400) * 86_400))
            .unwrap_or(UNIX_EPOCH);
        // A file untouched since then holds nothing newer.
        let files: Vec<_> = files_in(&dir)
            .into_iter()
            .filter(|f| f.modified >= since)
            .collect();
        let mut known = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
        let new: Vec<_> = files
            .iter()
            .filter(|f| {
                known
                    .get(&f.path)
                    .is_none_or(|(m, s, _)| *m != f.modified || *s != f.size)
            })
            .collect();
        let next = std::sync::atomic::AtomicUsize::new(0);
        let read = Mutex::new(Vec::new());
        std::thread::scope(|s| {
            for _ in 0..4.min(new.len()) {
                s.spawn(|| loop {
                    let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    let Some(f) = new.get(i) else { break };
                    let r = replies(&f.path);
                    read.lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .push((f.path.clone(), (f.modified, f.size, r)));
                });
            }
        });
        known.extend(read.into_inner().unwrap_or_else(|e| e.into_inner()));
        let paths: HashSet<_> = files.iter().map(|f| &f.path).collect();
        known.retain(|p, _| paths.contains(p));
        sum(files
            .iter()
            .filter_map(|f| known.get(&f.path))
            .flat_map(|(_, _, r)| r))
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_each_reply_once() {
        let reply = |id: &str, out: u32| {
            format!(
                r#"{{"type":"assistant","timestamp":"2026-12-23T14:05:00Z","requestId":"r{id}","message":{{"role":"assistant","id":"{id}","model":"claude-opus-5-6","usage":{{"input_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":100,"output_tokens":{out}}}}}}}"#
            )
        };
        let path = std::env::temp_dir().join(format!("gear-usage-{}.jsonl", std::process::id()));
        std::fs::write(
            &path,
            [reply("1", 1), reply("1", 20), reply("2", 7)].join("\n"),
        )
        .unwrap();
        let one = replies(&path);
        // The same replies again, from a session that was resumed.
        let rows = sum(one.iter().chain(one.iter()));
        assert_eq!(rows.len(), 1);
        assert_eq!(
            (
                rows[0].replies,
                rows[0].input,
                rows[0].output,
                rows[0].cached
            ),
            (2, 20, 27, 200)
        );
        assert_eq!(rows[0].hour, "2026-12-23T14");
        std::fs::remove_file(path).unwrap();
    }
}
