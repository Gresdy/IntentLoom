use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::cc_switch::{
    codex_config, config, gemini_config, hermes_config, openclaw_config, opencode_config,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMemoryFile {
    agent: &'static str,
    name: String,
    path: String,
}

const MAX_MEMORY_FILES_PER_DIRECTORY: usize = 256;
const MAX_MEMORY_BYTES: u64 = 1024 * 1024;

fn add_file(files: &mut Vec<AgentMemoryFile>, agent: &'static str, root: &Path, path: PathBuf) {
    let (Ok(root), Ok(path)) = (root.canonicalize(), path.canonicalize()) else {
        return;
    };
    if !path.starts_with(&root) || !path.is_file() {
        return;
    }
    let name = path
        .strip_prefix(&root)
        .unwrap_or(&path)
        .to_string_lossy()
        .into_owned();
    let path = path.to_string_lossy().into_owned();
    if !files
        .iter()
        .any(|file| file.path == path && file.agent == agent)
    {
        files.push(AgentMemoryFile { agent, name, path });
    }
}

fn markdown_files(
    files: &mut Vec<AgentMemoryFile>,
    agent: &'static str,
    root: &Path,
    folder: &Path,
) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries
        .filter_map(Result::ok)
        .take(MAX_MEMORY_FILES_PER_DIRECTORY)
    {
        if entry.file_type().is_ok_and(|kind| kind.is_file())
            && entry
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
        {
            add_file(files, agent, root, entry.path());
        }
    }
}

fn scan_memory_files() -> Vec<AgentMemoryFile> {
    let claude = config::get_claude_config_dir();
    let codex = codex_config::get_codex_config_dir();
    let gemini = gemini_config::get_gemini_dir();
    let opencode = opencode_config::get_opencode_dir();
    let openclaw = openclaw_config::get_openclaw_dir();
    let hermes = hermes_config::get_hermes_dir();
    let mut files = Vec::new();

    for (agent, root, paths) in [
        ("claude", &claude, &["CLAUDE.md"][..]),
        ("codex", &codex, &["AGENTS.md", "AGENTS.override.md"]),
        ("gemini", &gemini, &["GEMINI.md"]),
        ("opencode", &opencode, &["AGENTS.md"]),
        (
            "openclaw",
            &openclaw,
            &[
                "workspace/MEMORY.md",
                "workspace/memory.md",
                "workspace/USER.md",
                "workspace/SOUL.md",
            ],
        ),
        (
            "hermes",
            &hermes,
            &["memories/MEMORY.md", "memories/USER.md"],
        ),
    ] {
        for path in paths {
            add_file(&mut files, agent, root, root.join(path));
        }
    }

    markdown_files(&mut files, "codex", &codex, &codex.join("memories"));
    markdown_files(
        &mut files,
        "openclaw",
        &openclaw,
        &openclaw.join("workspace/memory"),
    );
    if let Ok(projects) = fs::read_dir(claude.join("projects")) {
        for project in projects
            .filter_map(Result::ok)
            .take(MAX_MEMORY_FILES_PER_DIRECTORY)
        {
            markdown_files(
                &mut files,
                "claude",
                &claude,
                &project.path().join("memory"),
            );
        }
    }
    files.sort_by(|a, b| (&a.agent, &a.name).cmp(&(&b.agent, &b.name)));
    files
}

#[tauri::command]
pub async fn list_agent_memory_files() -> Result<Vec<AgentMemoryFile>, String> {
    tauri::async_runtime::spawn_blocking(scan_memory_files)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn read_agent_memory_file(agent: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = scan_memory_files()
            .into_iter()
            .find(|file| file.agent == agent && file.path == path)
            .ok_or("文件不在已发现的 Agent 记忆目录中")?;
        let file = File::open(source.path).map_err(|error| error.to_string())?;
        let mut bytes = Vec::new();
        file.take(MAX_MEMORY_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > MAX_MEMORY_BYTES {
            return Err("文件超过 1 MiB 的预览上限".into());
        }
        String::from_utf8(bytes).map_err(|_| "仅支持 UTF-8 文本".into())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_markdown_inside_the_agent_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("agent");
        let notes = root.join("memories");
        fs::create_dir_all(&notes).unwrap();
        fs::write(notes.join("USER.md"), "Use short answers.").unwrap();
        fs::write(notes.join("config.json"), "{}").unwrap();
        let outside = dir.path().join("external.md");
        fs::write(&outside, "outside").unwrap();

        let mut files = Vec::new();
        markdown_files(&mut files, "hermes", &root, &notes);
        add_file(&mut files, "hermes", &root, outside);

        assert_eq!(files.len(), 1);
        assert_eq!(files[0].agent, "hermes");
        assert_eq!(
            files[0].name,
            Path::new("memories").join("USER.md").to_string_lossy()
        );
        assert_eq!(
            fs::read_to_string(&files[0].path).unwrap(),
            "Use short answers."
        );
    }
}
