use std::{
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

use serde_json::Value;

use super::utils::{extract_text, parse_timestamp_to_ms, truncate_summary, TITLE_MAX_CHARS};
use crate::cc_switch::session_manager::{SessionMessage, SessionMeta};

const MAX_BYTES: u64 = 64 * 1024 * 1024;

pub fn roots(provider: &str) -> Vec<PathBuf> {
    let home = crate::cc_switch::config::get_home_dir();
    match provider {
        "workbuddy" => [".workbuddy", ".workbuddy-ai"]
            .map(|name| home.join(name).join("projects"))
            .to_vec(),
        "dsh" => vec![std::env::var_os("DSH_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".dsh"))
            .join("sessions")],
        _ => Vec::new(),
    }
}

fn entries(path: &Path, directories: bool) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(move |item| {
            item.file_type().is_ok_and(|kind| {
                if directories {
                    kind.is_dir()
                } else {
                    kind.is_file()
                }
            })
        })
        .map(|item| item.path())
}

fn generation(path: &Path) -> Option<u64> {
    let name = path.file_name()?.to_str()?.strip_prefix("session.v")?;
    name.strip_suffix(".jsonl.zstd")
        .or_else(|| name.strip_suffix(".jsonl"))?
        .parse()
        .ok()
}

fn read_log(path: &Path) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut source: Box<dyn Read> = if path.extension().is_some_and(|ext| ext == "zstd") {
        Box::new(zstd::stream::read::Decoder::new(file).map_err(|error| error.to_string())?)
    } else {
        Box::new(BufReader::new(file))
    };
    let mut bytes = Vec::new();
    source
        .by_ref()
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("会话文件超过 64 MiB".into());
    }
    Ok(bytes)
}

fn records(bytes: &[u8]) -> impl Iterator<Item = Value> + '_ {
    bytes
        .lines()
        .filter_map(|line| serde_json::from_str(&line.ok()?).ok())
}

fn message(provider: &str, record: &Value) -> Option<SessionMessage> {
    let kind = record["type"].as_str()?;
    let (role, content, ts) = if provider == "workbuddy" {
        if kind != "message" {
            return None;
        }
        (
            record["role"].as_str()?,
            &record["content"],
            record.get("timestamp"),
        )
    } else {
        let role = match kind {
            "user/message" => "user",
            "assistant/message" => "assistant",
            _ => return None,
        };
        let data = &record["data"];
        let node = data.get("message").unwrap_or(data);
        (role, &node["content"], record.get("time"))
    };
    if !matches!(role, "user" | "assistant") {
        return None;
    }
    let mut text = extract_text(content);
    if provider == "workbuddy" && role == "user" {
        if let Some((_, rest)) = text.rsplit_once("<user_query>") {
            text = rest
                .split("</user_query>")
                .next()
                .unwrap_or(rest)
                .trim()
                .into();
        }
    }
    if text.trim().is_empty() {
        return None;
    }
    Some(SessionMessage {
        role: role.into(),
        content: text,
        ts: ts.and_then(parse_timestamp_to_ms),
    })
}

fn metadata(provider: &str, path: &Path) -> Option<SessionMeta> {
    let bytes = read_log(path).ok()?;
    let mut id = None;
    let mut cwd = None;
    let mut title = None;
    let mut prompt = None;
    let mut created_at = None;
    let mut last_active_at = None;
    for record in records(&bytes) {
        if provider == "dsh" && matches!(record["type"].as_str(), Some("session" | "header")) {
            id = record["id"].as_str().map(str::to_owned);
            created_at = record.get("createdAt").and_then(parse_timestamp_to_ms);
        } else if provider == "workbuddy" {
            id = id.or_else(|| record["sessionId"].as_str().map(str::to_owned));
            if let Some(name) = record["aiTitle"]
                .as_str()
                .filter(|name| !name.trim().is_empty())
            {
                title = Some(name.to_owned());
            }
        }
        cwd = cwd.or_else(|| {
            record["cwd"]
                .as_str()
                .filter(|cwd| !cwd.is_empty())
                .map(str::to_owned)
        });
        let time = record
            .get(if provider == "workbuddy" {
                "timestamp"
            } else {
                "time"
            })
            .and_then(parse_timestamp_to_ms);
        if let Some(time) = time {
            created_at = Some(created_at.map_or(time, |first| first.min(time)));
            last_active_at = Some(last_active_at.map_or(time, |last: i64| last.max(time)));
        }
        if prompt.is_none() {
            prompt = message(provider, &record)
                .filter(|message| message.role == "user")
                .map(|message| truncate_summary(&message.content, TITLE_MAX_CHARS));
        }
    }
    Some(SessionMeta {
        provider_id: provider.into(),
        session_id: id?,
        title: title.or(prompt),
        summary: None,
        project_dir: cwd,
        created_at,
        last_active_at,
        source_path: Some(path.to_str()?.into()),
        resume_command: None,
    })
}

pub fn scan(provider: &str) -> Vec<SessionMeta> {
    let mut result = Vec::new();
    for root in roots(provider) {
        for project in entries(&root, true) {
            if provider == "workbuddy" {
                result.extend(
                    entries(&project, false)
                        .filter(|path| path.extension().is_some_and(|ext| ext == "jsonl"))
                        .filter_map(|path| metadata(provider, &path)),
                );
            } else {
                result.extend(entries(&project, true).filter_map(|session| {
                    let (_, chosen) = entries(&session, false)
                        .filter_map(|path| generation(&path).map(|n| (n, path)))
                        .max()?;
                    metadata(provider, &chosen)
                }));
            }
        }
    }
    result
}

pub fn load_messages(provider: &str, path: &Path) -> Result<Vec<SessionMessage>, String> {
    let bytes = read_log(path)?;
    Ok(records(&bytes)
        .filter_map(|record| message(provider, &record))
        .collect())
}

#[cfg(test)]
#[test]
fn desktop_log_messages_are_extracted() {
    let dir = tempfile::tempdir().unwrap();
    let workbuddy = dir.path().join("session.jsonl");
    fs::write(&workbuddy, r#"{"type":"message","role":"user","sessionId":"test","content":[{"type":"input_text","text":"<user_query>hello</user_query>"}]}"#).unwrap();
    assert_eq!(
        metadata("workbuddy", &workbuddy).unwrap().session_id,
        "test"
    );
    assert_eq!(
        load_messages("workbuddy", &workbuddy).unwrap()[0].content,
        "hello"
    );
    let dsh = dir.path().join("session.v4.jsonl.zstd");
    let data = b"{\"type\":\"session\",\"id\":\"test\"}\n{\"type\":\"assistant/message\",\"data\":{\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"hello\"}]}}}";
    fs::write(&dsh, zstd::stream::encode_all(&data[..], 0).unwrap()).unwrap();
    assert_eq!(metadata("dsh", &dsh).unwrap().session_id, "test");
    assert_eq!(load_messages("dsh", &dsh).unwrap()[0].content, "hello");
}

#[cfg(test)]
#[test]
#[ignore = "requires native Agent session files on the test machine"]
fn scans_installed_desktop_agents() {
    for provider in ["workbuddy", "dsh"] {
        let sessions = scan(provider);
        assert!(!sessions.is_empty(), "{provider} did not return sessions");
        assert!(
            sessions.iter().any(|session| {
                session.source_path.as_ref().is_some_and(|path| {
                    load_messages(provider, Path::new(path))
                        .is_ok_and(|messages| !messages.is_empty())
                })
            }),
            "{provider} did not return readable messages"
        );
        println!("{provider}: {} local sessions", sessions.len());
    }
}
