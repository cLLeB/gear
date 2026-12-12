//! Keeps a repository's own configuration from running programs when Gear
//! merely looks at it. A `.git/config` arrives with any downloaded archive or
//! shared folder, and `core.fsmonitor`, `diff.external` and textconv drivers
//! there are commands git runs during `status`, `diff`, `log` and `blame` —
//! all of which Gear calls on its own as soon as a folder opens.
//!
//! User-requested writes keep their hooks; nothing here touches them.

use std::ffi::{OsStr, OsString};
use std::process::Command;

/// Subcommands whose patch output honours `diff.external` and textconv.
const DIFF_LIKE: &[&str] = &[
    "diff",
    "show",
    "log",
    "whatchanged",
    "diff-tree",
    "diff-index",
    "diff-files",
    "stash",
];

/// Subcommands that run textconv but take no `--no-ext-diff`.
const TEXTCONV_ONLY: &[&str] = &["blame", "annotate"];

/// Global options that consume the next argument.
const OPTS_WITH_VALUE: &[&str] = &[
    "-c",
    "-C",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--config-env",
];

/// Variables that point git at another repository, object store or config.
/// Inherited from whatever launched Gear (a git hook, an IDE task), they would
/// silently aim every call at the wrong place.
const REDIRECTING_VARS: &[&str] = &[
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_PREFIX",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GIT_EXTERNAL_DIFF",
];

/// Index of the subcommand, skipping global options and their values.
fn subcommand_index(args: &[OsString]) -> Option<usize> {
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].to_string_lossy();
        if OPTS_WITH_VALUE.contains(&arg.as_ref()) {
            i += 2;
        } else if arg.starts_with('-') {
            i += 1;
        } else {
            return Some(i);
        }
    }
    None
}

/// Rewrites a git argument list so the repository cannot run programs:
/// fsmonitor is switched off for every call (an empty path, since git 2.23
/// reads `false` as a hook name), and patch-producing reads skip external
/// diff and textconv drivers.
pub(crate) fn harden_args(args: &mut Vec<OsString>) {
    let Some(sub) = subcommand_index(args) else {
        return;
    };
    let name = args[sub].to_string_lossy().into_owned();
    // `stash` only produces patches through `stash show`.
    let diff_like = DIFF_LIKE.contains(&name.as_str())
        && (name != "stash" || args.get(sub + 1).is_some_and(|a| a == "show"));
    let insert_at = if name == "stash" { sub + 2 } else { sub + 1 };
    let has = |flag: &str| args[sub..].iter().any(|a| a == flag);
    let mut extra: Vec<OsString> = Vec::new();
    if diff_like && !has("--no-ext-diff") {
        extra.push("--no-ext-diff".into());
    }
    if (diff_like || TEXTCONV_ONLY.contains(&name.as_str())) && !has("--no-textconv") {
        extra.push("--no-textconv".into());
    }
    if !extra.is_empty() {
        let at = insert_at.min(args.len());
        args.splice(at..at, extra);
    }
    args.splice(sub..sub, ["-c".into(), "core.fsmonitor=".into()]);
}

/// The inherited variables to remove: the fixed list plus any numbered
/// `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>` that is actually set.
pub(crate) fn redirecting_env(inherited: impl Iterator<Item = OsString>) -> Vec<OsString> {
    let mut out: Vec<OsString> = REDIRECTING_VARS.iter().map(OsString::from).collect();
    for key in inherited {
        let numbered = key.to_str().is_some_and(|k| {
            k.starts_with("GIT_CONFIG_KEY_") || k.starts_with("GIT_CONFIG_VALUE_")
        });
        if numbered {
            out.push(key);
        }
    }
    out
}

/// Prepares a direct `git` invocation: strips inherited redirects.
pub(crate) fn strip_redirecting_env(cmd: &mut Command) {
    for name in redirecting_env(std::env::vars_os().map(|(k, _)| k)) {
        cmd.env_remove(name);
    }
}

/// For one-shot shell commands, which may run git anywhere in their text:
/// switch fsmonitor off through git's environment config (git 2.31+), which
/// ranks with `-c`. Any config the environment already injects is kept.
pub(crate) fn disable_fsmonitor_env(cmd: &mut Command) {
    for (key, value) in fsmonitor_env(std::env::var_os("GIT_CONFIG_COUNT").as_deref()) {
        cmd.env(key, value);
    }
}

fn fsmonitor_env(inherited_count: Option<&OsStr>) -> Vec<(String, String)> {
    let n: u32 = inherited_count
        .and_then(|c| c.to_str())
        .and_then(|c| c.trim().parse().ok())
        .unwrap_or(0);
    vec![
        ("GIT_CONFIG_COUNT".into(), (n + 1).to_string()),
        (format!("GIT_CONFIG_KEY_{n}"), "core.fsmonitor".into()),
        (format!("GIT_CONFIG_VALUE_{n}"), String::new()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(args: &[&str]) -> Vec<String> {
        let mut v: Vec<OsString> = args.iter().map(OsString::from).collect();
        harden_args(&mut v);
        v.into_iter()
            .map(|a| a.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn status_only_loses_fsmonitor() {
        assert_eq!(
            run(&["status", "--porcelain"]),
            ["-c", "core.fsmonitor=", "status", "--porcelain"]
        );
    }

    #[test]
    fn diff_reads_skip_external_programs() {
        assert_eq!(
            run(&["diff", "HEAD", "--", "a.rs"]),
            [
                "-c",
                "core.fsmonitor=",
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "HEAD",
                "--",
                "a.rs"
            ]
        );
        assert_eq!(
            run(&["-C", "/r", "log", "-p"]),
            [
                "-C",
                "/r",
                "-c",
                "core.fsmonitor=",
                "log",
                "--no-ext-diff",
                "--no-textconv",
                "-p"
            ]
        );
    }

    #[test]
    fn flags_already_present_are_not_repeated() {
        assert_eq!(
            run(&["show", "--no-textconv", "HEAD:a"]),
            [
                "-c",
                "core.fsmonitor=",
                "show",
                "--no-ext-diff",
                "--no-textconv",
                "HEAD:a"
            ]
        );
    }

    #[test]
    fn blame_gets_textconv_off_only() {
        assert_eq!(
            run(&["blame", "--porcelain", "a"]),
            [
                "-c",
                "core.fsmonitor=",
                "blame",
                "--no-textconv",
                "--porcelain",
                "a"
            ]
        );
    }

    #[test]
    fn stash_show_is_a_read_but_stash_push_is_not() {
        assert_eq!(
            run(&["stash", "show", "-p"]),
            [
                "-c",
                "core.fsmonitor=",
                "stash",
                "show",
                "--no-ext-diff",
                "--no-textconv",
                "-p"
            ]
        );
        assert_eq!(
            run(&["stash", "push"]),
            ["-c", "core.fsmonitor=", "stash", "push"]
        );
    }

    #[test]
    fn global_values_are_not_taken_for_the_subcommand() {
        assert_eq!(
            run(&["-c", "diff", "--git-dir", "log", "status"]),
            [
                "-c",
                "diff",
                "--git-dir",
                "log",
                "-c",
                "core.fsmonitor=",
                "status"
            ]
        );
    }

    #[test]
    fn version_probe_is_left_alone() {
        assert_eq!(run(&["--version"]), ["--version"]);
    }

    #[test]
    fn redirects_are_stripped_but_identity_is_kept() {
        let strip: Vec<String> = redirecting_env(
            [
                "PATH",
                "GIT_AUTHOR_NAME",
                "GIT_CONFIG_KEY_3",
                "GIT_CONFIG_VALUE_3",
                "GIT_CONFIG_GLOBAL",
            ]
            .into_iter()
            .map(OsString::from),
        )
        .into_iter()
        .map(|n| n.to_string_lossy().into_owned())
        .collect();
        for must in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_CONFIG_KEY_3",
            "GIT_CONFIG_VALUE_3",
        ] {
            assert!(strip.iter().any(|n| n == must), "{must}");
        }
        for keep in ["PATH", "GIT_AUTHOR_NAME", "GIT_CONFIG_GLOBAL"] {
            assert!(!strip.iter().any(|n| n == keep), "{keep}");
        }
    }

    #[test]
    fn fsmonitor_env_appends_after_inherited_config() {
        assert_eq!(
            fsmonitor_env(None),
            [
                ("GIT_CONFIG_COUNT".to_string(), "1".to_string()),
                ("GIT_CONFIG_KEY_0".to_string(), "core.fsmonitor".to_string()),
                ("GIT_CONFIG_VALUE_0".to_string(), String::new()),
            ]
        );
        assert_eq!(
            fsmonitor_env(Some(OsStr::new("2")))[1].0,
            "GIT_CONFIG_KEY_2"
        );
    }

    /// End to end against the installed git: a repository whose config names
    /// a program for fsmonitor and diff.external must not get it run.
    #[test]
    fn hostile_repository_config_runs_nothing() {
        let root = std::env::temp_dir().join(format!("gear-harden-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let marker = root.join("ran");
        let git = |args: &[&str]| {
            let mut v: Vec<OsString> = args.iter().map(OsString::from).collect();
            harden_args(&mut v);
            let mut cmd = Command::new("git");
            cmd.current_dir(&repo).args(&v);
            strip_redirecting_env(&mut cmd);
            cmd.output().unwrap()
        };
        let plain = |args: &[&str]| {
            Command::new("git")
                .current_dir(&repo)
                .args(args)
                .output()
                .unwrap();
        };
        plain(&["init", "-q"]);
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        plain(&["add", "a.txt"]);
        std::fs::write(repo.join("a.txt"), "two\n").unwrap();
        let payload = "echo ran > ../ran; false";
        plain(&["config", "core.fsmonitor", payload]);
        plain(&["config", "diff.external", &format!("sh -c '{payload}'")]);

        git(&["status", "--porcelain"]);
        git(&["diff"]);
        git(&["log", "-p"]);
        let ran = marker.exists();
        let _ = std::fs::remove_dir_all(&root);
        assert!(!ran, "repository config ran a program");
    }
}
