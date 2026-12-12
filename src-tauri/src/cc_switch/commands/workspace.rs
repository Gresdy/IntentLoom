#![allow(dead_code)]

use regex::Regex;
use std::{io::Read, path::Path};
use std::sync::LazyLock;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::cc_switch::config::write_text_file;
use crate::cc_switch::openclaw_config::get_openclaw_dir;

/// Allowed workspace filenames (whitelist for security)
const ALLOWED_FILES: &[&str] = &[
    "AGENTS.md",
    "SOUL.md",
    "USER.md",
    "IDENTITY.md",
    "TOOLS.md",
    "MEMORY.md",
    "HEARTBEAT.md",
    "BOOTSTRAP.md",
    "BOOT.md",
];

const MAX_MEMORY_SEARCH_BYTES: u64 = 1024 * 1024;
const MAX_MEMORY_PREVIEW_BYTES: u64 = 1024;

fn read_memory_prefix(path: &Path, limit: u64) -> std::io::Result<String> {
    let mut buffer = Vec::new();
    std::fs::File::open(path)?.take(limit).read_to_end(&mut buffer)?;
    Ok(String::from_utf8_lossy(&buffer).into_owned())
}

fn validate_filename(filename: &str) -> Result<(), String> {
    if !ALLOWED_FILES.contains(&filename) {
        return Err(format!(
            "Invalid workspace filename: {filename}. Allowed: {}",
            ALLOWED_FILES.join(", ")
        ));
    }
    Ok(())
}

// --- Daily memory files (memory/YYYY-MM-DD.md) ---

static DAILY_MEMORY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}\.md$").unwrap());

fn validate_daily_memory_filename(filename: &str) -> Result<(), String> {
    if !DAILY_MEMORY_RE.is_match(filename) {
        return Err(format!(
            "Invalid daily memory filename: {filename}. Expected: YYYY-MM-DD.md"
        ));
    }
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyMemoryFileInfo {
    pub filename: String,
    pub date: String,
    pub size_bytes: u64,
    pub modified_at: u64,
    pub preview: String,
}

// --- Daily memory commands ---

/// List all daily memory files under `workspace/memory/`.
#[tauri::command]
pub async fn cc_switch_list_daily_memory_files() -> Result<Vec<DailyMemoryFileInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let memory_dir = get_openclaw_dir().join("workspace").join("memory");

        if !memory_dir.exists() {
            return Ok(Vec::new());
        }

        let mut files: Vec<DailyMemoryFileInfo> = Vec::new();

        let entries = std::fs::read_dir(&memory_dir)
            .map_err(|e| format!("Failed to read memory directory: {e}"))?;

        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".md") {
                continue;
            }

            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            if !meta.is_file() {
                continue;
            }

            let date = name.trim_end_matches(".md").to_string();

            let size_bytes = meta.len();
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            let preview = read_memory_prefix(&entry.path(), MAX_MEMORY_PREVIEW_BYTES)
                .unwrap_or_default()
                .chars()
                .take(200)
                .collect::<String>();

            files.push(DailyMemoryFileInfo {
                filename: name,
                date,
                size_bytes,
                modified_at,
                preview,
            });
        }

        // Sort by filename descending (newest date first, YYYY-MM-DD.md)
        files.sort_by(|a, b| b.filename.cmp(&a.filename));

        Ok(files)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Read a daily memory file.
#[tauri::command]
pub async fn cc_switch_read_daily_memory_file(filename: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_daily_memory_filename(&filename)?;

        let path = get_openclaw_dir()
            .join("workspace")
            .join("memory")
            .join(&filename);

        if !path.exists() {
            return Ok(None);
        }

        std::fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| format!("Failed to read daily memory file {filename}: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Write a daily memory file (atomic write).
#[tauri::command]
pub async fn cc_switch_write_daily_memory_file(filename: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_daily_memory_filename(&filename)?;

        let memory_dir = get_openclaw_dir().join("workspace").join("memory");

        std::fs::create_dir_all(&memory_dir)
            .map_err(|e| format!("Failed to create memory directory: {e}"))?;

        let path = memory_dir.join(&filename);

        write_text_file(&path, &content)
            .map_err(|e| format!("Failed to write daily memory file {filename}: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Find the largest index `<= i` that is a valid UTF-8 char boundary.
/// Equivalent to the unstable `str::floor_char_boundary` (stabilized in 1.91).
fn floor_char_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// Find the smallest index `>= i` that is a valid UTF-8 char boundary.
/// Equivalent to the unstable `str::ceil_char_boundary` (stabilized in 1.91).
fn ceil_char_boundary(s: &str, mut i: usize) -> usize {
    if i >= s.len() {
        return s.len();
    }
    while !s.is_char_boundary(i) {
        i += 1;
    }
    i
}

fn memory_snippet(content: &str, folded_match: Option<usize>) -> String {
    let center = folded_match.map_or(0, |offset| {
        let mut folded_end = 0;
        content.char_indices().find_map(|(index, character)| {
            folded_end += character.to_lowercase().map(char::len_utf8).sum::<usize>();
            (folded_end > offset).then_some(index)
        }).unwrap_or(0)
    });
    let start = floor_char_boundary(content, center.saturating_sub(50));
    let end = ceil_char_boundary(content, (start + 120).min(content.len()));
    let mut snippet = String::new();
    if start > 0 {
        snippet.push_str("...");
    }
    snippet.push_str(&content[start..end]);
    if end < content.len() {
        snippet.push_str("...");
    }
    snippet
}

/// Search result for daily memory full-text search.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyMemorySearchResult {
    pub filename: String,
    pub date: String,
    pub size_bytes: u64,
    pub modified_at: u64,
    pub snippet: String,
    pub match_count: usize,
}

/// Full-text search across all daily memory files.
///
/// Performs case-insensitive search on both the date field and file content.
/// Returns results sorted by filename descending (newest first), each with a
/// snippet showing ~120 characters of context around the first match.
#[tauri::command]
pub async fn cc_switch_search_daily_memory_files(
    query: String,
) -> Result<Vec<DailyMemorySearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let memory_dir = get_openclaw_dir().join("workspace").join("memory");

        if !memory_dir.exists() || query.is_empty() {
            return Ok(Vec::new());
        }

        let query_lower: String = query.chars().flat_map(char::to_lowercase).collect();
        let mut results: Vec<DailyMemorySearchResult> = Vec::new();

        let entries = std::fs::read_dir(&memory_dir)
            .map_err(|e| format!("Failed to read memory directory: {e}"))?;

        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".md") {
                continue;
            }
            let meta = match entry.metadata() {
                Ok(m) if m.is_file() => m,
                _ => continue,
            };

            let date = name.trim_end_matches(".md").to_string();
            let content = match read_memory_prefix(&entry.path(), MAX_MEMORY_SEARCH_BYTES) {
                Ok(content) => content,
                Err(error) => {
                    log::warn!("Unable to read daily memory file {name}: {error}");
                    continue;
                }
            };
            let content_lower: String = content.chars().flat_map(char::to_lowercase).collect();
            let mut matches = content_lower.match_indices(&query_lower);
            let first_match = matches.next().map(|(index, _)| index);
            let match_count = usize::from(first_match.is_some()) + matches.count();
            if first_match.is_none() && !date.contains(&query_lower) {
                continue;
            }

            let snippet = memory_snippet(&content, first_match);
            let size_bytes = meta.len();
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);

            results.push(DailyMemorySearchResult {
                filename: name,
                date,
                size_bytes,
                modified_at,
                snippet,
                match_count,
            });
        }

        // Sort by filename descending (newest date first)
        results.sort_by(|a, b| b.filename.cmp(&a.filename));

        Ok(results)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Delete a daily memory file (idempotent).
#[tauri::command]
pub async fn cc_switch_delete_daily_memory_file(filename: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_daily_memory_filename(&filename)?;

        let path = get_openclaw_dir()
            .join("workspace")
            .join("memory")
            .join(&filename);

        if path.exists() {
            std::fs::remove_file(&path)
                .map_err(|e| format!("Failed to delete daily memory file {filename}: {e}"))?;
        }

        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

// --- Workspace file commands ---

/// Read an OpenClaw workspace file content.
/// Returns None if the file does not exist.
#[tauri::command]
pub async fn cc_switch_read_workspace_file(filename: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_filename(&filename)?;

        let path = get_openclaw_dir().join("workspace").join(&filename);

        if !path.exists() {
            return Ok(None);
        }

        std::fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| format!("Failed to read workspace file {filename}: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Write content to an OpenClaw workspace file (atomic write).
/// Creates the workspace directory if it does not exist.
#[tauri::command]
pub async fn cc_switch_write_workspace_file(filename: String, content: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        validate_filename(&filename)?;

        let workspace_dir = get_openclaw_dir().join("workspace");

        // Ensure workspace directory exists
        std::fs::create_dir_all(&workspace_dir)
            .map_err(|e| format!("Failed to create workspace directory: {e}"))?;

        let path = workspace_dir.join(&filename);

        write_text_file(&path, &content)
            .map_err(|e| format!("Failed to write workspace file {filename}: {e}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Open the workspace or memory directory in the system file manager.
/// `subdir`: "workspace" opens `~/.openclaw/workspace/`,
///           "memory" opens `~/.openclaw/workspace/memory/`.
#[tauri::command]
pub async fn cc_switch_open_workspace_directory(handle: AppHandle, subdir: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = match subdir.as_str() {
            "memory" => get_openclaw_dir().join("workspace").join("memory"),
            _ => get_openclaw_dir().join("workspace"),
        };

        if !dir.exists() {
            std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create directory: {e}"))?;
        }

        handle
            .opener()
            .open_path(dir.to_string_lossy().to_string(), None::<String>)
            .map_err(|e| format!("Failed to open directory: {e}"))?;

        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
#[test]
fn memory_search_reads_only_the_configured_prefix() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("2026-12-13.md");
    let mut contents = vec![b'a'; MAX_MEMORY_SEARCH_BYTES as usize];
    contents.extend_from_slice(b"outside the search window");
    std::fs::write(&path, contents).unwrap();

    let contents = read_memory_prefix(&path, MAX_MEMORY_SEARCH_BYTES).unwrap();
    assert_eq!(contents.len(), MAX_MEMORY_SEARCH_BYTES as usize);
    assert!(!contents.contains("outside the search window"));
}
