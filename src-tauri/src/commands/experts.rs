use crate::db::get_connection;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::command;
use walkdir::WalkDir;

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Expert {
    pub id: String,
    pub name: String,
    pub description: String,
    pub system_prompt: String,
    pub color: String,
    pub enabled: bool,
    pub is_template: bool,
    pub department: Option<String>,
    pub sort_order: i32,
    pub skills: Option<String>,
    pub mcp_servers: Option<String>,
    pub knowledge_base: Option<String>,
    pub avatar: Option<String>,
    pub model: Option<String>,
    pub is_active: bool,
    pub project_id: Option<String>,
}

fn row_to_expert(row: &rusqlite::Row) -> rusqlite::Result<Expert> {
    Ok(Expert {
        id: row.get("id")?,
        name: row.get("name")?,
        description: row.get("description")?,
        system_prompt: row.get("system_prompt")?,
        color: row.get("color")?,
        enabled: row.get::<_, i64>("enabled")? != 0,
        is_template: row.get::<_, i64>("is_template")? != 0,
        department: row.get("department")?,
        sort_order: row.get("sort_order")?,
        skills: row.get("skills")?,
        mcp_servers: row.get("mcp_servers")?,
        knowledge_base: row.get("knowledge_base")?,
        avatar: row.get("avatar")?,
        model: row.get("model")?,
        is_active: row.get::<_, i64>("is_active")? != 0,
        project_id: row.get("project_id")?,
    })
}

#[command]
pub async fn list_experts(project_id: Option<String>) -> Result<Vec<Expert>, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let conn = get_connection()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, description, system_prompt, color, enabled, is_template, \
             department, sort_order, skills, mcp_servers, knowledge_base, avatar, model, is_active, project_id \
             FROM experts ORDER BY sort_order ASC, name ASC",
        )
        .map_err(|e| e.to_string())?;
    let map_row = |row: &rusqlite::Row| -> rusqlite::Result<Expert> { row_to_expert(row) };
    let rows = stmt
        .query_map([], map_row)
        .map_err(|e| e.to_string())?;
    let all: Vec<Expert> = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?
            .into_iter()
        .filter(|e| match &project_id {
            Some(pid) => e.project_id.as_deref() == Some(pid.as_str()),
            None => true,
        })
        .collect();
    Ok(all)
    })
    .await
    .map_err(|e| format!("join error: {e}"))?
}

#[command]
pub async fn create_expert(
    name: String,
    description: Option<String>,
    system_prompt: Option<String>,
    color: Option<String>,
    avatar: Option<String>,
    skills: Option<Vec<String>>,
    mcp_servers: Option<Vec<String>>,
    knowledge_base: Option<Vec<String>>,
    model: Option<String>,
    is_active: Option<bool>,
    sort_order: Option<i32>,
    project_id: Option<String>,
) -> Result<Expert, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let id = format!(
        "exp-{}-{:x}",
        chrono::Utc::now().timestamp_millis(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0)
    );
    let conn = get_connection()?;
    conn.execute(
        "INSERT INTO experts (id, project_id, name, description, system_prompt, color, \
         skills, mcp_servers, knowledge_base, avatar, model, is_active, sort_order) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            id,
            project_id,
            name,
            description.unwrap_or_default(),
            system_prompt.unwrap_or_default(),
            color.unwrap_or_else(|| "#6366f1".to_string()),
            skills.map(|v| serde_json::to_string(&v).unwrap_or_default()),
            mcp_servers.map(|v| serde_json::to_string(&v).unwrap_or_default()),
            knowledge_base.map(|v| serde_json::to_string(&v).unwrap_or_default()),
            avatar,
            model,
            if is_active.unwrap_or(true) { 1 } else { 0 },
            sort_order.unwrap_or(0),
        ],
    )
    .map_err(|e| e.to_string())?;
        fetch_expert_with_conn(&conn, &id)
    })
    .await
    .map_err(|e| format!("join error: {e}"))?
}

fn fetch_expert_with_conn(conn: &Connection, id: &str) -> Result<Expert, String> {
    conn.query_row(
        "SELECT id, name, description, system_prompt, color, enabled, is_template, \
         department, sort_order, skills, mcp_servers, knowledge_base, avatar, model, is_active, project_id \
         FROM experts WHERE id = ?1",
        params![id],
        row_to_expert,
    )
    .map_err(|e| e.to_string())
}

#[command]
pub async fn update_expert(
    id: String,
    name: Option<String>,
    description: Option<String>,
    avatar: Option<String>,
    system_prompt: Option<String>,
    skills: Option<Vec<String>>,
    mcp_servers: Option<Vec<String>>,
    model: Option<String>,
    knowledge_base: Option<Vec<String>>,
    color: Option<String>,
    is_active: Option<bool>,
    sort_order: Option<i32>,
) -> Result<Expert, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let encode = |value: Option<Vec<String>>| {
            value.map(|list| serde_json::to_string(&list))
                .transpose().map_err(|error| error.to_string())
        };
        let mut conn = get_connection()?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let changed = tx.execute(
            "UPDATE experts SET
                name = COALESCE(?2, name), description = COALESCE(?3, description),
                avatar = COALESCE(?4, avatar), system_prompt = COALESCE(?5, system_prompt),
                skills = COALESCE(?6, skills), mcp_servers = COALESCE(?7, mcp_servers),
                model = COALESCE(?8, model), knowledge_base = COALESCE(?9, knowledge_base),
                color = COALESCE(?10, color), is_active = COALESCE(?11, is_active),
                sort_order = COALESCE(?12, sort_order)
             WHERE id = ?1",
            params![id, name, description, avatar, system_prompt, encode(skills)?,
                encode(mcp_servers)?, model, encode(knowledge_base)?, color, is_active, sort_order],
        ).map_err(|error| error.to_string())?;
        if changed == 0 {
            return Err(format!("Expert not found: {id}"));
        }
        let expert = fetch_expert_with_conn(&tx, &id)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(expert)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn delete_expert(id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let conn = get_connection()?;
    let n = conn
        .execute("DELETE FROM experts WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(n > 0)
    })
    .await
    .map_err(|e| format!("join error: {e}"))?
}

#[command]
pub async fn toggle_expert_active(id: String) -> Result<Expert, String> {
    tauri::async_runtime::spawn_blocking(move || {
    let conn = get_connection()?;
    conn.execute(
        "UPDATE experts SET is_active = 1 - is_active WHERE id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
        fetch_expert_with_conn(&conn, &id)
    })
    .await
    .map_err(|e| format!("join error: {e}"))?
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub path: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub files: Vec<ScannedFile>,
}

#[command]
pub async fn scan_expert_files(app: tauri::AppHandle) -> Result<Option<ScanResult>, String> {
    let Some(dir_path) = crate::cc_switch::commands::config::cc_switch_pick_directory(app, None).await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&dir_path);
        if !path.is_dir() {
            return Err(format!("Not a directory: {dir_path}"));
        }
        let mut files = Vec::new();
        for entry in WalkDir::new(&path).max_depth(3).follow_links(false).into_iter().flatten() {
            let file = entry.path();
            if entry.file_type().is_file() && file.extension().is_some_and(|ext| ext == "md") {
                if let Ok(content) = std::fs::read_to_string(file) {
                    files.push(ScannedFile {
                        path: file.to_string_lossy().into_owned(),
                        content,
                    });
                }
            }
        }
        Ok(Some(ScanResult { files }))
    })
    .await
    .map_err(|e| format!("join error: {e}"))?
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImportExpertRequest {
    pub expert_id: String,
    pub project_id: Option<String>,
    pub name: String,
    pub system_prompt: String,
    pub description: Option<String>,
    pub color: Option<String>,
    pub skills: Option<Vec<String>>,
}

#[command]
pub async fn import_expert_to_project(request: ImportExpertRequest) -> Result<Expert, String> {
    // Delegates to the async `create_expert` above. We cannot await an
    // async fn from inside a non-async `spawn_blocking` closure, so just
    // call it directly — it already offloads its own DB work to
    // spawn_blocking internally, so the call remains non-blocking.
    create_expert(
        request.name,
        request.description,
        Some(request.system_prompt),
        request.color,
        None,
        request.skills,
        None,
        None,
        None,
        Some(true),
        None,
        request.project_id,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fetch_after_write_reuses_existing_connection() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE experts (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
                system_prompt TEXT NOT NULL, color TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
                is_template INTEGER NOT NULL DEFAULT 0, department TEXT, sort_order INTEGER NOT NULL DEFAULT 0,
                skills TEXT, mcp_servers TEXT, knowledge_base TEXT, avatar TEXT, model TEXT,
                is_active INTEGER NOT NULL DEFAULT 1, project_id TEXT
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO experts (id, name, description, system_prompt, color) VALUES (?1, ?2, '', '', '#fff')",
            params!["expert-1", "Reviewer"],
        )
        .unwrap();

        let expert = fetch_expert_with_conn(&conn, "expert-1").unwrap();
        assert_eq!(expert.name, "Reviewer");
    }
}

fn library_snapshot(conn: &Connection, replacement: Option<String>) -> Result<Option<String>, String> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS expert_library (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)").map_err(|e| e.to_string())?;
    if let Some(data) = replacement {
        let rows: Vec<serde_json::Value> = serde_json::from_str(&data).map_err(|e| e.to_string())?;
        if rows.is_empty() || rows.iter().any(|row| !row["metadata"]["name"].is_string() || !row["id"].is_string()) {
            return Err("专家库为空或格式错误，已保留原库".into());
        }
        conn.execute("INSERT OR REPLACE INTO expert_library VALUES (1, ?1)", [&data]).map_err(|e| e.to_string())?;
        return Ok(None);
    }
    use rusqlite::OptionalExtension;
    conn.query_row("SELECT data FROM expert_library WHERE id=1", [], |row| row.get(0)).optional().map_err(|e| e.to_string())
}

#[command]
pub async fn expert_library(replacement: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        library_snapshot(&conn, replacement)
    }).await.map_err(|e| e.to_string())?
}

#[test]
fn library_rejects_invalid_replacement() {
    let db = Connection::open_in_memory().unwrap();
    let data = r#"[{"id":"a","metadata":{"name":"A"}}]"#;
    assert_eq!(library_snapshot(&db, None).unwrap(), None);
    library_snapshot(&db, Some(data.into())).unwrap();
    assert!(library_snapshot(&db, Some("[]".into())).is_err());
    assert_eq!(library_snapshot(&db, None).unwrap().as_deref(), Some(data));
}
