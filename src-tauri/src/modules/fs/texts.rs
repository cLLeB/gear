//! The project's text files, for an index kept elsewhere: only those that
//! changed since it last looked.

use std::collections::HashMap;
use std::io::Read;
use std::time::UNIX_EPOCH;

use ignore::WalkBuilder;
use serde::Serialize;

use super::to_canon;
use crate::modules::workspace::{resolve_path, WorkspaceEnv};

const MAX_FILE: u64 = 300 * 1024;
const MAX_FILES: usize = 20_000;
/// At once, so that a first look at a big project comes in parts.
const MAX_ANSWER: usize = 4 * 1024 * 1024;

#[derive(Serialize)]
pub struct ChangedText {
    pub path: String,
    pub stamp: String,
    /// None when it isn't text.
    pub text: Option<String>,
}

#[derive(Serialize)]
pub struct ChangedTexts {
    pub files: Vec<ChangedText>,
    /// Every file there is now, relative to the root.
    pub all: Vec<String>,
    /// Ask again for the rest.
    pub more: bool,
}

fn text_of(path: &std::path::Path) -> Option<String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.iter().take(8_000).any(|b| *b == 0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn changed_texts(root: &std::path::Path, known: &HashMap<String, String>) -> ChangedTexts {
    let mut out = ChangedTexts {
        files: Vec::new(),
        all: Vec::new(),
        more: false,
    };
    let mut size = 0;
    let walker = WalkBuilder::new(root)
        .hidden(true)
        .parents(true)
        .follow_links(false)
        .filter_entry(|e| {
            e.depth() == 0
                || !matches!(
                    e.file_name().to_str(),
                    Some("node_modules" | "target" | "vendor" | "dist" | "__pycache__")
                )
        })
        .build();
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() == 0 || meta.len() > MAX_FILE {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(root) else {
            continue;
        };
        let path = to_canon(rel);
        let time = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        let stamp = format!("{}-{}", time.map_or(0, |t| t.as_millis()), meta.len());
        let same = known.get(&path) == Some(&stamp);
        out.all.push(path.clone());
        if !same {
            if size >= MAX_ANSWER {
                out.more = true;
            } else {
                let text = text_of(entry.path());
                size += text.as_ref().map_or(0, String::len);
                out.files.push(ChangedText { path, stamp, text });
            }
        }
        if out.all.len() >= MAX_FILES {
            break;
        }
    }
    out
}

#[tauri::command]
pub async fn fs_changed_texts(
    root: String,
    known: HashMap<String, String>,
    workspace: Option<WorkspaceEnv>,
) -> Result<ChangedTexts, String> {
    let root = resolve_path(&root, &WorkspaceEnv::from_option(workspace));
    if !root.is_dir() {
        return Err("not a directory".into());
    }
    tauri::async_runtime::spawn_blocking(move || changed_texts(&root, &known))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_only_what_changed() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src/node_modules")).unwrap();
        std::fs::write(dir.path().join("src/a.ts"), "one").unwrap();
        std::fs::write(dir.path().join("b.bin"), [1u8, 0, 2]).unwrap();
        std::fs::write(dir.path().join("src/node_modules/x.js"), "x").unwrap();
        let first = changed_texts(dir.path(), &HashMap::new());
        assert_eq!(first.all.len(), 2);
        let text = |p: &str, c: &ChangedTexts| {
            c.files
                .iter()
                .find(|f| f.path == p)
                .and_then(|f| f.text.clone())
        };
        assert_eq!(text("src/a.ts", &first).as_deref(), Some("one"));
        assert_eq!(text("b.bin", &first), None);
        let known: HashMap<_, _> = first
            .files
            .iter()
            .map(|f| (f.path.clone(), f.stamp.clone()))
            .collect();
        assert!(changed_texts(dir.path(), &known).files.is_empty());
        std::fs::write(dir.path().join("src/a.ts"), "longer").unwrap();
        let second = changed_texts(dir.path(), &known);
        assert_eq!(second.files.len(), 1);
        assert_eq!(text("src/a.ts", &second).as_deref(), Some("longer"));
    }
}
