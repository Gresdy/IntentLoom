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
    let roots = {
        let conn = crate::db::get_connection()?;
        let mut statement = conn
            .prepare("SELECT path FROM projects")
            .map_err(|error| error.to_string())?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| error.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|error| error.to_string())?
    };

    for root in roots {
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
        crate::db::get_connection()?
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
        collect_project_changes(&repo, &root).map(Some)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn collect_project_changes(
    repo: &git2::Repository,
    root: &Path,
) -> Result<Vec<ProjectChange>, String> {
    let mut changes = git_changes(repo, Path::new(""))?;
    for name in repo
        .worktrees()
        .map_err(|error| error.to_string())?
        .iter()
        .flatten()
    {
        let worktree = repo
            .find_worktree(name)
            .map_err(|error| error.to_string())?;
        let Ok(path) = worktree.path().canonicalize() else {
            continue;
        };
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        if relative.as_os_str().is_empty() {
            continue;
        }
        let linked = git2::Repository::open(&path).map_err(|error| error.to_string())?;
        if linked
            .workdir()
            .and_then(|dir| dir.canonicalize().ok())
            .as_ref()
            != Some(&path)
        {
            continue;
        }
        changes.extend(git_changes(&linked, relative)?);
    }
    changes.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(changes)
}

fn git_changes(repo: &git2::Repository, prefix: &Path) -> Result<Vec<ProjectChange>, String> {
    use git2::Status as S;
    let mut options = git2::StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true);
    let statuses = repo
        .statuses(Some(&mut options))
        .map_err(|error| error.to_string())?;
    Ok(statuses
        .iter()
        .map(|entry| {
            let status = entry.status();
            ProjectChange {
                path: if prefix.as_os_str().is_empty() {
                    String::from_utf8_lossy(entry.path_bytes()).into_owned()
                } else {
                    format!(
                        "{}/{}",
                        prefix
                            .to_string_lossy()
                            .replace(std::path::MAIN_SEPARATOR, "/"),
                        String::from_utf8_lossy(entry.path_bytes())
                    )
                },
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
        .collect())
}

#[command]
pub async fn read_dir(dir_path: String) -> Result<Vec<FileNode>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = canonical_project_path(Path::new(&dir_path))?;
        if !path.is_dir() {
            return Err(format!("Not a directory: {dir_path}"));
        }

        let repo = git2::Repository::discover(&path).ok();
        let entries = std::fs::read_dir(path).map_err(|error| error.to_string())?;
        let mut nodes: Vec<FileNode> = entries
            .filter_map(|entry| {
                let entry = entry.ok()?;
                if !visible_project_entry(&entry.path(), repo.as_ref()) {
                    return None;
                }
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

#[derive(Serialize)]
struct ProjectSearchHit {
    file: String,
    line: usize,
    preview: String,
}

#[derive(Serialize)]
pub struct ProjectSearchResults {
    hits: Vec<ProjectSearchHit>,
    limited: bool,
}

#[command]
pub async fn search_code(query: String, dir_path: String) -> Result<ProjectSearchResults, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let query = query.trim();
        if query.is_empty() || query.chars().count() > 256 {
            return Err("请输入 1 到 256 个字符".into());
        }
        let root = canonical_project_path(Path::new(&dir_path))?;
        if !root.is_dir() {
            return Err("项目目录不可用".into());
        }
        Ok(search_project(&root, query))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn visible_project_entry(path: &Path, repo: Option<&git2::Repository>) -> bool {
    let Some(name) = path.file_name() else { return false };
    let name = name.to_string_lossy();
    !name.starts_with('.')
        && !matches!(name.as_ref(), "node_modules" | "target" | "dist" | "vendor")
        && !repo.is_some_and(|repo| {
            repo.workdir()
                .and_then(|root| path.strip_prefix(root).ok())
                .is_some_and(|relative| repo.status_should_ignore(relative).unwrap_or(false))
        })
}

fn search_project(root: &Path, query: &str) -> ProjectSearchResults {
    const MAX_ENTRIES: usize = 12_000;
    const MAX_FILE_BYTES: u64 = 1024 * 1024;
    const MAX_TOTAL_BYTES: usize = 80 * 1024 * 1024;
    const MAX_HITS: usize = 150;
    let resolved_root = root.canonicalize().ok();
    let root = resolved_root.as_deref().unwrap_or(root);
    let needle = query.to_lowercase();
    let mut hits = Vec::new();
    let mut bytes_read = 0;
    let repo = git2::Repository::discover(root).ok();
    let entries = walkdir::WalkDir::new(root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| entry.depth() == 0 || visible_project_entry(entry.path(), repo.as_ref()));
    for (index, entry) in entries.enumerate() {
        if index >= MAX_ENTRIES || bytes_read >= MAX_TOTAL_BYTES || hits.len() == MAX_HITS {
            return ProjectSearchResults { hits, limited: true };
        }
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file()
            || !entry.metadata().is_ok_and(|meta| meta.len() <= MAX_FILE_BYTES)
        {
            continue;
        }
        let Ok(file) = std::fs::File::open(entry.path()) else { continue };
        let mut bytes = Vec::new();
        let result = file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes);
        bytes_read += bytes.len();
        if result.is_err() || bytes.len() as u64 > MAX_FILE_BYTES || bytes.contains(&0) {
            continue;
        }
        let Ok(content) = std::str::from_utf8(&bytes) else { continue };
        for (line, text) in content.lines().enumerate() {
            if text.to_lowercase().contains(&needle) {
                if hits.len() == MAX_HITS {
                    return ProjectSearchResults { hits, limited: true };
                }
                hits.push(ProjectSearchHit {
                    file: entry.path().strip_prefix(root).unwrap_or(entry.path()).to_string_lossy().into_owned(),
                    line: line + 1,
                    preview: text.trim().chars().take(240).collect(),
                });
            }
        }
    }
    ProjectSearchResults { hits, limited: false }
}

#[command]
pub async fn open_directory(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = canonical_project_path(Path::new(&path))?;
        if !path.is_dir() {
            return Err("Path is not a directory".to_string());
        }
        opener::open(path).map_err(|error| format!("Failed to open directory: {error}"))
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_search_reads_text_and_skips_ignored_and_binary_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        git2::Repository::init(dir).unwrap();
        std::fs::write(dir.join(".gitignore"), "ignored.txt").unwrap();
        std::fs::write(dir.join("ignored.txt"), "needle").unwrap();
        std::fs::write(dir.join("binary.dat"), b"\0needle").unwrap();
        std::fs::create_dir(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("node_modules/index.js"), "needle").unwrap();
        std::fs::write(dir.join("code.rs"), "first\nThe Needle appears here\n").unwrap();

        let result = search_project(dir, "nEEdle");
        assert!(!result.limited);
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].file, "code.rs");
        assert_eq!(result.hits[0].line, 2);
        assert_eq!(result.hits[0].preview, "The Needle appears here");
    }

    #[test]
    fn project_refresh_discovers_linked_worktrees_inside_the_root() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().join("project");
        let repo = git2::Repository::init(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let signature = git2::Signature::now("IntentLoom", "test@example.invalid").unwrap();
        let tree_id = repo.treebuilder(None).unwrap().write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        repo.commit(Some("HEAD"), &signature, &signature, "initial", &tree, &[])
            .unwrap();

        assert!(collect_project_changes(&repo, &root).unwrap().is_empty());

        let linked = root.join("feature");
        repo.worktree("feature", &linked, None).unwrap();
        std::fs::write(linked.join("notes.txt"), "local").unwrap();

        let external = temporary.path().join("external");
        repo.worktree("external", &external, None).unwrap();
        std::fs::write(external.join("private.txt"), "external").unwrap();

        let changes = collect_project_changes(&repo, &root).unwrap();
        assert!(changes
            .iter()
            .any(|change| change.path == "feature/notes.txt" && change.worktree == "A"));
        assert!(!changes
            .iter()
            .any(|change| change.path.ends_with("private.txt")));
    }
}
