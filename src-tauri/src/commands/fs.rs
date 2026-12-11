use std::io::Read;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::command;

#[derive(Debug, Serialize, Deserialize)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub file_type: String,
}

fn canonical_project_path(path: &Path) -> Result<PathBuf, String> {
    let canonical =
        std::fs::canonicalize(path).map_err(|error| format!("Failed to resolve path: {error}"))?;
    let conn = crate::db::get_connection();
    let mut statement = conn
        .prepare("SELECT path FROM projects")
        .map_err(|error| error.to_string())?;
    let roots = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?;

    for root in roots.flatten() {
        let Ok(canonical_root) = std::fs::canonicalize(root) else {
            continue;
        };
        if canonical.starts_with(canonical_root) {
            return Ok(canonical);
        }
    }

    Err("Path is outside the registered project directories".to_string())
}

#[command]
pub async fn pick_project_directory(
    app: tauri::AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    let Some(path) =
        crate::cc_switch::commands::config::cc_switch_pick_directory(app, default_path).await?
    else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::fs::canonicalize(path).map_err(|error| error.to_string())?;
        if !root.is_dir() {
            return Err("请选择文件夹".into());
        }
        let path = root.to_str().ok_or("目录路径不是有效的 UTF-8")?;
        let name = root
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or(path);
        crate::db::get_connection()
            .execute(
                "INSERT OR IGNORE INTO projects (name, path) VALUES (?1, ?2)",
                (name, path),
            )
            .map_err(|error| error.to_string())?;
        Ok(Some(path.to_owned()))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
pub struct ProjectChange {
    path: String,
    index: String,
    worktree: String,
}

fn git_change(
    status: git2::Status,
    added: git2::Status,
    modified: git2::Status,
    deleted: git2::Status,
    renamed: git2::Status,
    typechange: git2::Status,
) -> String {
    for (flag, code) in [
        (added, "A"),
        (modified, "M"),
        (deleted, "D"),
        (renamed, "R"),
        (typechange, "T"),
    ] {
        if status.contains(flag) {
            return code.into();
        }
    }
    String::new()
}

#[command]
pub async fn project_git_changes(dir_path: String) -> Result<Option<Vec<ProjectChange>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use git2::Status as S;

        let root = canonical_project_path(Path::new(&dir_path))?;
        // Open exactly this root. A registered subdirectory must never expose
        // files from its parent repository.
        let repo = match git2::Repository::open(&root) {
            Ok(repo)
                if repo
                    .workdir()
                    .and_then(|path| path.canonicalize().ok())
                    .as_ref()
                    == Some(&root) =>
            {
                repo
            }
            Ok(_) => return Ok(None),
            Err(error) if error.code() == git2::ErrorCode::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let mut options = git2::StatusOptions::new();
        options
            .include_untracked(true)
            .recurse_untracked_dirs(true)
            .renames_head_to_index(true);
        let statuses = repo
            .statuses(Some(&mut options))
            .map_err(|error| error.to_string())?;
        let changes = statuses
            .iter()
            .map(|entry| {
                let status = entry.status();
                ProjectChange {
                    path: String::from_utf8_lossy(entry.path_bytes()).into_owned(),
                    index: git_change(
                        status,
                        S::INDEX_NEW,
                        S::INDEX_MODIFIED,
                        S::INDEX_DELETED,
                        S::INDEX_RENAMED,
                        S::INDEX_TYPECHANGE,
                    ),
                    worktree: if status.contains(S::CONFLICTED) {
                        "U".into()
                    } else {
                        git_change(
                            status,
                            S::WT_NEW,
                            S::WT_MODIFIED,
                            S::WT_DELETED,
                            S::WT_RENAMED,
                            S::WT_TYPECHANGE,
                        )
                    },
                }
            })
            .collect();
        Ok(Some(changes))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[command]
pub async fn read_dir(dir_path: String) -> Result<Vec<FileNode>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = canonical_project_path(Path::new(&dir_path))?;
        if !path.is_dir() {
            return Err(format!("Not a directory: {dir_path}"));
        }

        let entries = std::fs::read_dir(path).map_err(|error| error.to_string())?;
        let mut nodes: Vec<FileNode> = entries
            .filter_map(|entry| {
                let entry = entry.ok()?;
                let file_name = entry.file_name().to_string_lossy().to_string();
                let file_path = entry.path().to_string_lossy().to_string();
                let file_type = if entry.path().is_dir() {
                    "directory".to_string()
                } else {
                    "file".to_string()
                };
                Some(FileNode {
                    name: file_name,
                    path: file_path,
                    file_type,
                })
            })
            .collect();

        nodes.sort_by(
            |left, right| match (&left.file_type[..], &right.file_type[..]) {
                ("directory", "file") => std::cmp::Ordering::Less,
                ("file", "directory") => std::cmp::Ordering::Greater,
                _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
            },
        );
        Ok(nodes)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn read_file(file_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = canonical_project_path(Path::new(&file_path))?;
        if !path.is_file() {
            return Err(format!("Not a file: {file_path}"));
        }
        const MAX_PREVIEW_BYTES: u64 = 1024 * 1024;
        let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
        let mut bytes = Vec::new();
        file.take(MAX_PREVIEW_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_PREVIEW_BYTES {
            return Err("文件超过 1 MiB 的预览上限".into());
        }
        if bytes.contains(&0) {
            return Err("此文件无法按文本预览".into());
        }
        String::from_utf8(bytes).map_err(|_| "仅支持 UTF-8 文本预览".into())
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn open_directory(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::fs::canonicalize(path)
            .map_err(|error| format!("Failed to resolve directory: {error}"))?;
        if !path.is_dir() {
            return Err("Path is not a directory".to_string());
        }
        opener::open(path).map_err(|error| format!("Failed to open directory: {error}"))
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}
