//! Reading aloud: a piece of text goes to a reading service on this computer or
//! to Ollama, both through OpenAI's `/v1/audio/speech`, and comes back as WAV.

use serde::{Deserialize, Serialize};
use std::time::Duration;

const SERVICE_ADDRESS: &str = "http://127.0.0.1:8880";
const OLLAMA_ADDRESS: &str = "http://127.0.0.1:11434";
/// Characters at once; the UI sends far shorter pieces.
const MOST: usize = 4096;
/// Bytes of an answer; the longest piece is some ten minutes, 48 kB a second.
const LARGEST: u64 = 40_000_000;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Off,
    Service,
    Ollama,
}

/// The settings for reading aloud. Each source keeps its own address and voice,
/// so that switching back and forth loses nothing. An empty address means the
/// usual one.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Speech {
    pub source: Source,
    pub service_url: String,
    pub service_voice: String,
    pub ollama_url: String,
    pub ollama_model: String,
    pub ollama_voice: String,
}

impl Default for Speech {
    fn default() -> Self {
        Speech {
            source: Source::Service,
            service_url: String::new(),
            service_voice: "default".into(),
            ollama_url: String::new(),
            ollama_model: "phonon:de".into(),
            ollama_voice: "default".into(),
        }
    }
}

/// A speech model with its voices. The reading service has one, without a name.
#[derive(Debug, Serialize)]
pub struct Model {
    pub name: String,
    pub voices: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum SpeechError {
    SpeechOff,
    SpeechEmpty,
    SpeechTooLong,
    /// The reading service has to run on this computer.
    SpeechNotLocal,
    SpeechInvalidAddress,
    SpeechUnreachable,
    SpeechTimeout,
    /// `detail` is the source's own reason, for the console.
    SpeechRefused { status: u16, detail: String },
    SpeechUnexpectedAnswer,
    SpeechFailed,
}

/// The address without a trailing slash or `/v1`.
fn base(speech: &Speech) -> Result<String, SpeechError> {
    let (address, usual) = match speech.source {
        Source::Off => return Err(SpeechError::SpeechOff),
        Source::Service => (&speech.service_url, SERVICE_ADDRESS),
        Source::Ollama => (&speech.ollama_url, OLLAMA_ADDRESS),
    };
    let address = address.trim().trim_end_matches('/');
    let address = address.strip_suffix("/v1").unwrap_or(address);
    let address = if address.is_empty() { usual } else { address };
    if speech.source == Source::Service && !is_local(address) {
        return Err(SpeechError::SpeechNotLocal);
    }
    if !address.starts_with("http://") && !address.starts_with("https://") {
        return Err(SpeechError::SpeechInvalidAddress);
    }
    Ok(address.to_string())
}

fn is_local(address: &str) -> bool {
    address.strip_prefix("http://").is_some_and(|host| {
        let (name, port) = host.split_once(':').unwrap_or((host, "80"));
        matches!(name, "127.0.0.1" | "localhost") && port.parse::<u16>().is_ok()
    })
}

/// Asks the source; `body` makes it a POST. No proxy and no redirect: either
/// could carry the text to somewhere the settings do not name.
fn ask(url: &str, body: Option<serde_json::Value>, timeout: Duration) -> Result<ureq::Body, SpeechError> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(timeout))
        .build()
        .into();
    let response = match body {
        Some(body) => agent.post(url).header("Content-Type", "application/json").send(body.to_string()),
        None => agent.get(url).call(),
    }
    .map_err(failed)?;
    let status = response.status();
    let mut body = response.into_body();
    if status.is_success() {
        return Ok(body);
    }
    let text = body.with_config().limit(10_000).read_to_string().unwrap_or_default();
    let detail = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|told| told["error"]["message"].as_str().or(told["error"].as_str()).map(str::to_string))
        .unwrap_or_default();
    Err(SpeechError::SpeechRefused { status: status.as_u16(), detail })
}

fn failed(error: ureq::Error) -> SpeechError {
    use ureq::Error as U;
    match error {
        U::Timeout(_) => SpeechError::SpeechTimeout,
        U::ConnectionFailed | U::Io(_) | U::HostNotFound => SpeechError::SpeechUnreachable,
        U::BadUri(_) => SpeechError::SpeechInvalidAddress,
        _ => SpeechError::SpeechFailed,
    }
}

fn ask_json(url: &str, body: Option<serde_json::Value>) -> Result<serde_json::Value, SpeechError> {
    ask(url, body, Duration::from_secs(10))?
        .read_json()
        .map_err(|_| SpeechError::SpeechUnexpectedAnswer)
}

/// The WAV of `text`.
pub fn speak(speech: &Speech, text: &str) -> Result<Vec<u8>, SpeechError> {
    let base = base(speech)?;
    if text.trim().is_empty() {
        return Err(SpeechError::SpeechEmpty);
    }
    if text.chars().count() > MOST {
        return Err(SpeechError::SpeechTooLong);
    }
    let voice = match speech.source {
        Source::Ollama => speech.ollama_voice.trim(),
        _ => speech.service_voice.trim(),
    };
    let mut body = serde_json::json!({
        "input": text,
        "voice": if voice.is_empty() { "default" } else { voice },
        "response_format": "wav",
    });
    if speech.source == Source::Ollama {
        body["model"] = speech.ollama_model.trim().into();
    }
    // The first piece may have to wait until the model is loaded.
    ask(&format!("{base}/v1/audio/speech"), Some(body), Duration::from_secs(120))?
        .with_config()
        .limit(LARGEST)
        .read_to_vec()
        .map_err(failed)
}

/// What the source offers to read with.
pub fn models(speech: &Speech) -> Result<Vec<Model>, SpeechError> {
    let base = base(speech)?;
    let names = |told: &serde_json::Value| -> Option<Vec<String>> {
        Some(told["voices"].as_array()?.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
    };
    if speech.source == Source::Service {
        let told = ask_json(&format!("{base}/v1/audio/voices"), None)?;
        let voices = names(&told).ok_or(SpeechError::SpeechUnexpectedAnswer)?;
        return Ok(vec![Model { name: String::new(), voices }]);
    }
    let told = ask_json(&format!("{base}/api/tags"), None)?;
    let all = told["models"].as_array().ok_or(SpeechError::SpeechUnexpectedAnswer)?;
    let mut found = Vec::new();
    for model in all {
        let speaks = model["capabilities"].as_array().is_some_and(|can| can.iter().any(|c| c == "speech"));
        let Some(name) = model["name"].as_str().filter(|_| speaks) else { continue };
        let shown = ask_json(&format!("{base}/api/show"), Some(serde_json::json!({ "model": name })))?;
        found.push(Model { name: name.to_string(), voices: names(&shown).unwrap_or_default() });
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    /// Answers one request after another with `answers`; gives the address, and
    /// what was asked.
    fn answering(answers: &[(&str, &str)]) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let answers: Vec<String> = answers
            .iter()
            .map(|(head, body)| format!("HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()))
            .collect();
        let asked = std::thread::spawn(move || {
            answers
                .iter()
                .map(|answer| {
                    let (mut stream, _) = listener.accept().unwrap();
                    let mut asked = Vec::new();
                    let mut some = [0; 4096];
                    loop {
                        let n = stream.read(&mut some).unwrap();
                        asked.extend_from_slice(&some[..n]);
                        let text = String::from_utf8_lossy(&asked).to_string();
                        let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
                        let head = head.to_lowercase();
                        let done = match head.lines().find_map(|l| l.strip_prefix("content-length:")) {
                            Some(long) => body.len() >= long.trim().parse().unwrap(),
                            None => true,
                        };
                        if n == 0 || done {
                            stream.write_all(answer.as_bytes()).unwrap();
                            return text;
                        }
                    }
                })
                .collect()
        });
        (address, asked)
    }

    fn by_service(address: &str) -> Speech {
        Speech { service_url: address.into(), service_voice: "Anton".into(), ..Speech::default() }
    }

    fn by_ollama(address: &str) -> Speech {
        Speech { source: Source::Ollama, ollama_url: address.into(), ..Speech::default() }
    }

    fn code(error: SpeechError) -> String {
        serde_json::to_value(error).unwrap()["code"].as_str().unwrap().to_string()
    }

    #[test]
    fn the_service_speaks_in_its_own_voice() {
        let (address, asked) = answering(&[("200 OK", "RIFFton"), ("200 OK", r#"{"voices":["Anton","Henrik"]}"#)]);
        let speech = by_service(&format!(" {address}/v1/ "));
        assert_eq!(speak(&speech, "Es wurde hell.").unwrap(), b"RIFFton");
        assert_eq!(models(&speech).unwrap()[0].voices, ["Anton", "Henrik"]);
        let asked = asked.join().unwrap();
        assert!(asked[0].starts_with("POST /v1/audio/speech "), "{}", asked[0]);
        assert!(asked[0].contains("Es wurde hell.") && asked[0].contains(r#""voice":"Anton""#));
        assert!(!asked[0].contains(r#""model""#));
        assert!(asked[1].starts_with("GET /v1/audio/voices "), "{}", asked[1]);
    }

    #[test]
    fn ollama_is_asked_for_a_model_and_lists_those_that_speak() {
        let (address, asked) = answering(&[
            ("200 OK", "RIFFton"),
            ("200 OK", r#"{"models":[{"name":"chat","capabilities":["completion"]},{"name":"voice:de","capabilities":["speech"]},{"name":"old"}]}"#),
            ("200 OK", r#"{"voices":["default"]}"#),
        ]);
        let speech = by_ollama(&address);
        speak(&speech, "Es wurde hell.").unwrap();
        let found = models(&speech).unwrap();
        assert_eq!((found.len(), found[0].name.as_str()), (1, "voice:de"));
        assert_eq!(found[0].voices, ["default"]);
        assert!(asked.join().unwrap()[0].contains(r#""model":"phonon:de""#));
    }

    #[test]
    fn what_goes_wrong_has_its_own_code() {
        let speak_at = |speech: Speech| speak(&speech, "Hallo").unwrap_err();
        let (address, _asked) = answering(&[("400 Bad Request", r#"{"error":{"message":"Unknown voice"}}"#)]);
        match speak_at(by_service(&address)) {
            SpeechError::SpeechRefused { status: 400, detail } => assert_eq!(detail, "Unknown voice"),
            other => panic!("{other:?}"),
        }
        let (address, _asked) = answering(&[("200 OK", "{}")]);
        assert_eq!(code(models(&by_service(&address)).unwrap_err()), "speech_unexpected_answer");
        // Nothing listens on port 9.
        assert_eq!(code(speak_at(by_service("http://127.0.0.1:9"))), "speech_unreachable");
        assert_eq!(code(speak_at(by_ollama("somewhere"))), "speech_invalid_address");
        assert_eq!(code(speak_at(Speech { source: Source::Off, ..Speech::default() })), "speech_off");
        assert_eq!(code(speak(&by_service(""), " \n").unwrap_err()), "speech_empty");
        assert_eq!(code(speak(&by_service(""), &"a".repeat(MOST + 1)).unwrap_err()), "speech_too_long");
    }

    #[test]
    fn the_service_is_only_asked_on_this_computer() {
        for address in [
            "http://example.org",
            "https://127.0.0.1:8880",
            "http://127.0.0.1.example.org:8880",
            "http://127.0.0.1:8880@example.org",
            "http://localhost@example.org",
            "http://localhost:80/../x",
        ] {
            assert_eq!(code(speak(&by_service(address), "Hallo").unwrap_err()), "speech_not_local", "{address}");
        }
        assert_eq!(base(&by_service("")).unwrap(), SERVICE_ADDRESS);
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let (elsewhere, _never) = answering(&[("200 OK", "RIFFton")]);
        let (address, _asked) = answering(&[(&format!("307 Temporary Redirect\r\nLocation: {elsewhere}/"), "")]);
        match speak(&by_service(&address), "Hallo").unwrap_err() {
            SpeechError::SpeechRefused { status: 307, .. } => {}
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn settings_without_the_new_fields_get_the_usual_ones() {
        let speech: Speech = serde_json::from_str(r#"{"source":"ollama"}"#).unwrap();
        assert_eq!(speech.source, Source::Ollama);
        assert_eq!(speech.ollama_model, "phonon:de");
    }

    /// Needs the reading service and Ollama with `phonon:de` here:
    /// `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn both_sources_here_read() {
        for speech in [Speech::default(), by_ollama("")] {
            assert!(models(&speech).unwrap().iter().any(|m| !m.voices.is_empty()));
            let wav = speak(&speech, "Draußen wurde es langsam hell.").unwrap();
            assert!(wav.starts_with(b"RIFF") && wav.len() > 20_000);
        }
    }
}
