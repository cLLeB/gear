//! Voice input with the operating system's own speech recognition.
//!
//! On Windows this is the dictation engine behind Win+H
//! (Windows.Media.SpeechRecognition): no key and no download. macOS exposes
//! its recogniser to the webview, so it is handled in the frontend; Linux has
//! none. Words stream to the UI while the user speaks.

use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum VoiceEvent {
    /// Words so far in the current phrase; replaced by the next event.
    Partial { text: String },
    /// A finished phrase.
    Final { text: String },
    /// Listening stopped, with a reason when it was not the user.
    End { reason: Option<String> },
}

#[derive(Serialize, Default)]
pub struct SystemVoice {
    pub available: bool,
    /// BCP-47 tags the engine can take dictation in on this computer.
    pub languages: Vec<String>,
    pub default_language: Option<String>,
}

#[derive(Default)]
pub struct VoiceState(Mutex<Option<imp::Session>>);

/// Whether this computer has built-in dictation, and in which languages.
#[tauri::command]
pub async fn voice_system_info() -> SystemVoice {
    tauri::async_runtime::spawn_blocking(imp::info)
        .await
        .unwrap_or_default()
}

/// Starts listening on the default microphone. Fails with a short code the UI
/// explains: `privacy`, `microphone`, `language`, or a message.
#[tauri::command]
pub async fn voice_system_start(
    state: State<'_, VoiceState>,
    language: Option<String>,
    on_event: Channel<VoiceEvent>,
) -> Result<(), String> {
    let previous = state.0.lock().map_err(|e| e.to_string())?.take();
    let session = tauri::async_runtime::spawn_blocking(move || {
        if let Some(p) = previous {
            p.stop();
        }
        imp::start(language, on_event)
    })
    .await
    .map_err(|e| e.to_string())??;
    *state.0.lock().map_err(|e| e.to_string())? = Some(session);
    Ok(())
}

/// Stops listening; words still being recognised arrive before `End`.
#[tauri::command]
pub async fn voice_system_stop(state: State<'_, VoiceState>) -> Result<(), String> {
    let session = state.0.lock().map_err(|e| e.to_string())?.take();
    if let Some(s) = session {
        tauri::async_runtime::spawn_blocking(move || s.stop())
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Opens the system settings page that blocks voice input.
#[tauri::command]
pub fn voice_open_settings(page: String) -> Result<(), String> {
    let target = settings_target(&page).ok_or_else(|| format!("no settings page for {page}"))?;
    let opener = if cfg!(windows) {
        "explorer.exe"
    } else {
        "open"
    };
    std::process::Command::new(opener)
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn settings_target(page: &str) -> Option<&'static str> {
    if cfg!(windows) {
        match page {
            "privacy" => Some("ms-settings:privacy-speech"),
            "microphone" => Some("ms-settings:privacy-microphone"),
            "language" => Some("ms-settings:speech"),
            "sound" => Some("ms-settings:sound"),
            _ => None,
        }
    } else if cfg!(target_os = "macos") {
        match page {
            "privacy" => Some(
                "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
            ),
            "microphone" => {
                Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
            }
            _ => None,
        }
    } else {
        None
    }
}

#[cfg(windows)]
mod imp {
    use super::{SystemVoice, VoiceEvent};
    use tauri::ipc::Channel;
    use windows::core::{Error, HSTRING};
    use windows::Foundation::{TimeSpan, TypedEventHandler};
    use windows::Globalization::Language;
    use windows::Media::SpeechRecognition::{
        SpeechRecognitionResultStatus as Status, SpeechRecognitionScenario,
        SpeechRecognitionTopicConstraint, SpeechRecognizer,
    };

    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// Pause this long, or say nothing this long after starting (Windows'
    /// default is 5 s), and Windows ends the session by itself.
    const SILENCE_SECONDS: i64 = 60;
    /// "The speech privacy policy was not accepted": online speech is off.
    const E_PRIVACY: u32 = 0x8004_5509;
    const E_ACCESS_DENIED: u32 = 0x8007_0005;

    /// The recogniser, and whether Gear asked it to stop.
    pub struct Session(SpeechRecognizer, Arc<AtomicBool>);

    impl Session {
        pub fn stop(&self) {
            self.1.store(true, Ordering::SeqCst);
            let stopped = self
                .0
                .ContinuousRecognitionSession()
                .and_then(|s| s.StopAsync())
                .and_then(|a| a.get());
            // Already ended by silence: nothing left to stop.
            if let Err(e) = stopped {
                log::debug!("voice: stop: {e}");
            }
        }
    }

    pub fn info() -> SystemVoice {
        let languages: Vec<String> = SpeechRecognizer::SupportedTopicLanguages()
            .map(|list| {
                list.into_iter()
                    .filter_map(|l| l.LanguageTag().ok().map(|t| t.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let default_language = SpeechRecognizer::SystemSpeechLanguage()
            .and_then(|l| l.LanguageTag())
            .ok()
            .map(|t| t.to_string());
        SystemVoice {
            available: !languages.is_empty(),
            languages,
            default_language,
        }
    }

    fn explain(e: &Error) -> String {
        match e.code().0 as u32 {
            E_PRIVACY => "privacy".into(),
            E_ACCESS_DENIED => "microphone".into(),
            _ => e.message(),
        }
    }

    /// Why a session ended. Windows also reports cancels of its own as
    /// `UserCanceled`, so one Gear did not ask for is a problem to show, not a
    /// normal stop.
    fn reason(status: Status, asked: bool) -> Option<String> {
        match status {
            Status::Success => None,
            Status::UserCanceled if asked => None,
            Status::UserCanceled => Some("canceled".into()),
            Status::TimeoutExceeded => Some("silence".into()),
            Status::MicrophoneUnavailable => Some("microphone".into()),
            Status::NetworkFailure => Some("network".into()),
            Status::TopicLanguageNotSupported | Status::GrammarLanguageMismatch => {
                Some("language".into())
            }
            Status::AudioQualityFailure => Some("audio".into()),
            other => Some(format!("speech recognition stopped ({})", other.0)),
        }
    }

    pub fn start(
        language: Option<String>,
        on_event: Channel<VoiceEvent>,
    ) -> Result<Session, String> {
        let asked = Arc::new(AtomicBool::new(false));
        let recognizer = create(language, on_event, asked.clone()).map_err(|e| explain(&e))??;
        recognizer
            .ContinuousRecognitionSession()
            .and_then(|s| s.StartAsync())
            .and_then(|a| a.get())
            .map_err(|e| explain(&e))?;
        Ok(Session(recognizer, asked))
    }

    /// Outer error: the API failed. Inner error: it answered, but can't dictate.
    fn create(
        language: Option<String>,
        on_event: Channel<VoiceEvent>,
        asked: Arc<AtomicBool>,
    ) -> windows::core::Result<Result<SpeechRecognizer, String>> {
        let language = match language.filter(|l| !l.is_empty()) {
            Some(tag) => Language::CreateLanguage(&HSTRING::from(tag))?,
            None => SpeechRecognizer::SystemSpeechLanguage()?,
        };
        let recognizer = SpeechRecognizer::Create(&language)?;
        let dictation = SpeechRecognitionTopicConstraint::Create(
            SpeechRecognitionScenario::Dictation,
            &HSTRING::from("dictation"),
        )?;
        recognizer.Constraints()?.Append(&dictation)?;
        let compiled = recognizer.CompileConstraintsAsync()?.get()?.Status()?;
        if compiled != Status::Success {
            return Ok(Err(
                reason(compiled, false).unwrap_or_else(|| "language".into())
            ));
        }

        let silence = TimeSpan {
            Duration: SILENCE_SECONDS * 10_000_000,
        };
        recognizer.Timeouts()?.SetInitialSilenceTimeout(silence)?;
        let session = recognizer.ContinuousRecognitionSession()?;
        session.SetAutoStopSilenceTimeout(silence)?;

        let out = on_event.clone();
        recognizer.HypothesisGenerated(&TypedEventHandler::new(
            move |_, args: windows::core::Ref<'_, HypothesisArgs>| {
                let text = hypothesis(args.ok()?)?;
                let _ = out.send(VoiceEvent::Partial { text });
                Ok(())
            },
        ))?;
        let out = on_event.clone();
        session.ResultGenerated(&TypedEventHandler::new(
            move |_, args: windows::core::Ref<'_, ResultArgs>| {
                let text = finished(args.ok()?)?;
                let _ = out.send(VoiceEvent::Final { text });
                Ok(())
            },
        ))?;
        session.Completed(&TypedEventHandler::new(
            move |_, args: windows::core::Ref<'_, CompletedArgs>| {
                let reason = reason(args.ok()?.Status()?, asked.load(Ordering::SeqCst));
                let _ = on_event.send(VoiceEvent::End { reason });
                Ok(())
            },
        ))?;
        Ok(Ok(recognizer))
    }

    use windows::Media::SpeechRecognition::{
        SpeechContinuousRecognitionCompletedEventArgs as CompletedArgs,
        SpeechContinuousRecognitionResultGeneratedEventArgs as ResultArgs,
        SpeechRecognitionHypothesisGeneratedEventArgs as HypothesisArgs,
    };

    fn hypothesis(args: &HypothesisArgs) -> windows::core::Result<String> {
        Ok(args.Hypothesis()?.Text()?.to_string())
    }

    fn finished(args: &ResultArgs) -> windows::core::Result<String> {
        Ok(args.Result()?.Text()?.to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Talks to the real speech service: run by hand on a Windows desktop.
        /// `cargo test voice -- --ignored --nocapture`
        #[test]
        #[ignore]
        fn starts_or_explains_why_not() {
            let i = info();
            println!("{:?} default {:?}", i.languages, i.default_language);
            assert!(i.available);
            match start(None, Channel::new(|_| Ok(()))) {
                Ok(s) => {
                    println!("listening");
                    s.stop();
                }
                Err(e) => println!("refused: {e}"),
            }
        }

        #[test]
        fn known_failures_become_codes_the_ui_explains() {
            let code = |c: u32| explain(&Error::from_hresult(windows::core::HRESULT(c as i32)));
            assert_eq!(code(E_PRIVACY), "privacy");
            assert_eq!(code(E_ACCESS_DENIED), "microphone");
            assert_eq!(reason(Status::Success, false), None);
            assert_eq!(
                reason(Status::TimeoutExceeded, false).as_deref(),
                Some("silence")
            );
            // Windows' own cancel is reported; one Gear asked for is not.
            assert_eq!(
                reason(Status::UserCanceled, false).as_deref(),
                Some("canceled")
            );
            assert_eq!(reason(Status::UserCanceled, true), None);
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{SystemVoice, VoiceEvent};
    use tauri::ipc::Channel;

    pub struct Session;

    impl Session {
        pub fn stop(&self) {}
    }

    pub fn info() -> SystemVoice {
        SystemVoice::default()
    }

    pub fn start(
        _language: Option<String>,
        _on_event: Channel<VoiceEvent>,
    ) -> Result<Session, String> {
        Err("this system has no built-in dictation".into())
    }
}
