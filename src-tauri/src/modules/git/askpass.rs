//! Answers what git and ssh would ask on a terminal: a user name, a password,
//! a key's passphrase, whether to trust a new host.
//!
//! git runs the program named by GIT_ASKPASS (ssh: SSH_ASKPASS) with the
//! question as its argument and reads the answer from its output. That program
//! is Gear itself: started that way it passes the question to the running app
//! over a loopback connection that exists only while the command runs and is
//! guarded by a one-time token, and the app shows a dialog. The answer goes to
//! git and nowhere else; it is never logged or written to disk.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

/// Set for the helper: where to ask, and the token.
const ENV: &str = "GEAR_ASKPASS";
const ANSWER_LIMIT: Duration = Duration::from_secs(300);
const MAX_LINE: u64 = 16 * 1024;

type Answer = Option<(String, bool)>;

static APP: OnceLock<AppHandle> = OnceLock::new();
static NEXT: AtomicU64 = AtomicU64::new(1);
static OPEN: Mutex<Option<HashMap<u64, mpsc::Sender<Answer>>>> = Mutex::new(None);
/// Answers the user asked to keep until Gear closes, by question.
static KEPT: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Text,
    Secret,
    Confirm,
}

#[derive(Clone, Serialize)]
struct Question {
    id: u64,
    kind: Kind,
    prompt: String,
    /// The command that asks, e.g. "git push".
    what: String,
    /// The last answer to this very question was wrong.
    again: bool,
}

fn kind_of(prompt: &str) -> Kind {
    let p = prompt.to_ascii_lowercase();
    if p.contains("(yes/no") {
        Kind::Confirm
    } else if p.starts_with("username") || p.starts_with("login") {
        Kind::Text
    } else {
        // Unknown questions are hidden, to be safe.
        Kind::Secret
    }
}

pub fn init(app: AppHandle) {
    let _ = APP.set(app);
}

struct Shared {
    token: String,
    what: String,
    over: AtomicBool,
    waiting: AtomicUsize,
    asked: Mutex<Vec<String>>,
    /// Names given in this command, to keep along with their password.
    names: Mutex<Vec<(String, String)>>,
    cancelled: AtomicBool,
}

/// Lets one command ask questions, for as long as this exists.
pub struct Asker {
    shared: Arc<Shared>,
    address: String,
}

impl Asker {
    /// None when questions can't be shown; the command then fails as it would
    /// without a terminal.
    pub fn start(what: &str) -> Option<Self> {
        APP.get()?;
        Self::listen(what)
    }

    fn listen(what: &str) -> Option<Self> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).ok()?;
        let token: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let listener = TcpListener::bind("127.0.0.1:0").ok()?;
        let address = listener.local_addr().ok()?.to_string();
        let shared = Arc::new(Shared {
            token,
            what: what.to_string(),
            over: AtomicBool::new(false),
            waiting: AtomicUsize::new(0),
            asked: Mutex::new(Vec::new()),
            names: Mutex::new(Vec::new()),
            cancelled: AtomicBool::new(false),
        });
        let mine = Arc::clone(&shared);
        thread::spawn(move || {
            for stream in listener.incoming() {
                if mine.over.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(stream) = stream else { continue };
                let mine = Arc::clone(&mine);
                thread::spawn(move || serve(stream, &mine));
            }
        });
        Some(Self { shared, address })
    }

    pub fn apply(&self, cmd: &mut Command) {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        // git and ssh from Git for Windows take forward slashes.
        let exe = crate::modules::fs::to_canon(exe);
        cmd.env(ENV, format!("{}|{}", self.address, self.shared.token))
            .env("GIT_ASKPASS", &exe)
            .env("SSH_ASKPASS", &exe)
            .env("SSH_ASKPASS_REQUIRE", "force");
        // Older ssh asks this way only when it thinks there is a display.
        #[cfg(unix)]
        if std::env::var_os("DISPLAY").is_none() {
            cmd.env("DISPLAY", ":0");
        }
    }

    /// Someone is reading a question: the command isn't stuck.
    pub fn waiting(&self) -> bool {
        self.shared.waiting.load(Ordering::SeqCst) > 0
    }

    /// The user didn't answer.
    pub fn cancelled(&self) -> bool {
        self.shared.cancelled.load(Ordering::SeqCst)
    }

    /// The sign-in failed: a kept answer it used must not be used again.
    pub fn forget(&self) {
        if let (Ok(asked), Ok(mut kept)) = (self.shared.asked.lock(), KEPT.lock()) {
            if let Some(kept) = kept.as_mut() {
                for q in asked.iter() {
                    kept.remove(q);
                }
            }
        }
    }
}

impl Drop for Asker {
    fn drop(&mut self) {
        self.shared.over.store(true, Ordering::SeqCst);
        // Wakes the listener so that it sees it is over.
        let _ = TcpStream::connect(&self.address);
    }
}

/// Waits for a command to end. The time the user takes to answer doesn't count.
pub fn wait_for<T>(
    rx: &mpsc::Receiver<T>,
    limit: Duration,
    asker: Option<&Asker>,
) -> Result<T, mpsc::RecvTimeoutError> {
    let Some(asker) = asker else {
        return rx.recv_timeout(limit);
    };
    let mut left = limit;
    loop {
        let began = Instant::now();
        match rx.recv_timeout(left.min(Duration::from_millis(250))) {
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if !asker.waiting() {
                    left = left.saturating_sub(began.elapsed());
                }
                if left.is_zero() {
                    return Err(mpsc::RecvTimeoutError::Timeout);
                }
            }
            done => return done,
        }
    }
}

fn read_line(stream: &TcpStream) -> Option<Value> {
    let mut line = String::new();
    BufReader::new(stream.take(MAX_LINE))
        .read_line(&mut line)
        .ok()?;
    serde_json::from_str(&line).ok()
}

fn serve(mut stream: TcpStream, shared: &Shared) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let Some(request) = read_line(&stream) else {
        return;
    };
    if request["token"].as_str() != Some(shared.token.as_str()) {
        return;
    }
    let prompt: String = request["prompt"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(2000)
        .collect();
    shared.waiting.fetch_add(1, Ordering::SeqCst);
    let answer = answer_to(prompt.trim(), shared, ask);
    shared.waiting.fetch_sub(1, Ordering::SeqCst);
    let _ = writeln!(stream, "{}", json!({ "answer": answer }));
}

fn answer_to(
    prompt: &str,
    shared: &Shared,
    ask: impl Fn(&Question, &AtomicBool) -> Answer,
) -> Option<String> {
    // Asked twice within one command: the first answer was wrong.
    let again = {
        let mut asked = shared.asked.lock().ok()?;
        let again = asked.iter().any(|q| q == prompt);
        asked.push(prompt.to_string());
        again
    };
    let kind = kind_of(prompt);
    if let Ok(mut kept) = KEPT.lock() {
        let kept = kept.get_or_insert_with(HashMap::new);
        if again {
            kept.remove(prompt);
        } else if let Some(a) = kept.get(prompt) {
            return Some(a.clone());
        }
    }
    let question = Question {
        id: NEXT.fetch_add(1, Ordering::SeqCst),
        kind,
        prompt: prompt.to_string(),
        what: shared.what.clone(),
        again,
    };
    let Some((answer, keep)) = ask(&question, &shared.over) else {
        shared.cancelled.store(true, Ordering::SeqCst);
        return None;
    };
    let mut names = shared.names.lock().ok()?;
    if kind == Kind::Text {
        names.push((prompt.to_string(), answer.clone()));
    }
    if keep && kind != Kind::Confirm {
        if let Ok(mut kept) = KEPT.lock() {
            let kept = kept.get_or_insert_with(HashMap::new);
            kept.extend(names.drain(..));
            kept.insert(prompt.to_string(), answer.clone());
        }
    }
    Some(answer)
}

/// Shows the question and waits for its answer, or for the command to be over.
fn ask(question: &Question, over: &AtomicBool) -> Answer {
    let app = APP.get()?;
    let (tx, rx) = mpsc::channel();
    OPEN.lock()
        .ok()?
        .get_or_insert_with(HashMap::new)
        .insert(question.id, tx);
    let _ = app.emit("askpass:question", question.clone());
    let began = Instant::now();
    let answer = loop {
        match rx.recv_timeout(Duration::from_millis(300)) {
            Ok(a) => break a,
            Err(mpsc::RecvTimeoutError::Timeout)
                if !over.load(Ordering::SeqCst) && began.elapsed() < ANSWER_LIMIT => {}
            Err(_) => break None,
        }
    };
    if let Ok(mut open) = OPEN.lock() {
        if let Some(open) = open.as_mut() {
            open.remove(&question.id);
        }
    }
    let _ = app.emit("askpass:over", question.id);
    answer
}

/// The user's answer, or None when they cancelled.
#[tauri::command]
pub fn askpass_answer(id: u64, answer: Option<String>, keep: bool) {
    if let Ok(mut open) = OPEN.lock() {
        if let Some(tx) = open.as_mut().and_then(|o| o.remove(&id)) {
            let _ = tx.send(answer.map(|a| (a, keep)));
        }
    }
}

/// When git or ssh started this program to ask something: asks the app, prints
/// the answer and returns the exit code. None for a normal start.
pub fn run_as_helper() -> Option<i32> {
    let target = std::env::var(ENV).ok()?;
    let mut args = std::env::args().skip(1);
    let prompt = args.next()?;
    if args.next().is_some() {
        return None;
    }
    Some(match fetch_answer(&target, &prompt) {
        Some(answer) => {
            println!("{answer}");
            0
        }
        None => 1,
    })
}

fn fetch_answer(target: &str, prompt: &str) -> Option<String> {
    let (address, token) = target.split_once('|')?;
    let mut stream = TcpStream::connect(address).ok()?;
    stream
        .set_read_timeout(Some(ANSWER_LIMIT + Duration::from_secs(10)))
        .ok()?;
    writeln!(stream, "{}", json!({ "token": token, "prompt": prompt })).ok()?;
    read_line(&stream)?["answer"].as_str().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared() -> Shared {
        Shared {
            token: "t".into(),
            what: "git push".into(),
            over: AtomicBool::new(false),
            waiting: AtomicUsize::new(0),
            asked: Mutex::new(Vec::new()),
            names: Mutex::new(Vec::new()),
            cancelled: AtomicBool::new(false),
        }
    }

    #[test]
    fn tells_questions_apart() {
        assert_eq!(kind_of("Username for 'https://example.com': "), Kind::Text);
        assert_eq!(
            kind_of("Password for 'https://me@example.com': "),
            Kind::Secret
        );
        assert_eq!(
            kind_of("Enter passphrase for key '/home/username/.ssh/id_ed25519': "),
            Kind::Secret
        );
        assert_eq!(
            kind_of("Are you sure you want to continue connecting (yes/no/[fingerprint])?"),
            Kind::Confirm
        );
        assert_eq!(kind_of("Enter PIN: "), Kind::Secret);
    }

    #[test]
    fn keeps_an_answer_only_when_asked_and_until_it_fails() {
        let q = "Password for 'https://keep.test': ";
        let said = |a: &str, keep: bool| {
            let a = a.to_string();
            move |_: &Question, _: &AtomicBool| Some((a.clone(), keep))
        };
        let never = |_: &Question, _: &AtomicBool| -> Answer { panic!("asked again") };
        assert_eq!(
            answer_to(q, &shared(), said("one", false)).as_deref(),
            Some("one")
        );
        assert_eq!(
            answer_to(q, &shared(), said("two", true)).as_deref(),
            Some("two")
        );
        // Kept: no question this time.
        let s = shared();
        assert_eq!(answer_to(q, &s, never).as_deref(), Some("two"));
        // Asked again by the same command, so it was wrong.
        assert_eq!(
            answer_to(q, &s, said("three", false)).as_deref(),
            Some("three")
        );
        assert_eq!(answer_to(q, &shared(), |_, _| None), None);

        // A name goes with the password it was given for.
        let name = "Username for 'https://keep.test': ";
        let s = shared();
        answer_to(name, &s, said("me", false));
        answer_to(q, &s, said("four", true));
        assert_eq!(answer_to(name, &shared(), never).as_deref(), Some("me"));
    }

    #[test]
    fn the_helper_gets_an_answer_only_with_the_token() {
        let asker = Asker::listen("git push").unwrap();
        KEPT.lock()
            .unwrap()
            .get_or_insert_with(HashMap::new)
            .insert("PIN for wire test:".into(), "42".into());
        let target = format!("{}|{}", asker.address, asker.shared.token);
        assert_eq!(
            fetch_answer(&target, "PIN for wire test: ").as_deref(),
            Some("42")
        );
        let forged = format!("{}|{}", asker.address, "0".repeat(64));
        assert_eq!(fetch_answer(&forged, "PIN for wire test: "), None);
        asker.forget();
        assert!(!KEPT
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .contains_key("PIN for wire test:"));
    }

    #[test]
    fn time_spent_answering_does_not_count() {
        let asker = Asker::listen("git push").unwrap();
        asker.shared.waiting.store(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(700));
            let _ = tx.send(1);
        });
        assert_eq!(
            wait_for(&rx, Duration::from_millis(300), Some(&asker)),
            Ok(1)
        );
        asker.shared.waiting.store(0, Ordering::SeqCst);
        let (_tx, rx) = mpsc::channel::<i32>();
        assert!(wait_for(&rx, Duration::from_millis(300), Some(&asker)).is_err());
    }
}
