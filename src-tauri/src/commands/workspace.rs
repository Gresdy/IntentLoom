use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

pub(crate) fn initialize(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace_state (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            revision INTEGER NOT NULL,
            selected_conversation TEXT,
            selected_project TEXT
        );
        CREATE TABLE IF NOT EXISTS workspace_records (
            kind TEXT NOT NULL CHECK(kind IN ('chat','project','memory')),
            id TEXT NOT NULL,
            position INTEGER NOT NULL,
            data TEXT NOT NULL,
            PRIMARY KEY(kind, id)
        );
        CREATE TABLE IF NOT EXISTS workspace_messages (
            conversation_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            data TEXT NOT NULL,
            PRIMARY KEY(conversation_id, position)
        );
        CREATE TABLE IF NOT EXISTS workspace_attachments (
            conversation_id TEXT NOT NULL,
            message_position INTEGER NOT NULL,
            position INTEGER NOT NULL,
            data TEXT NOT NULL,
            PRIMARY KEY(conversation_id, message_position, position),
            FOREIGN KEY(conversation_id, message_position)
                REFERENCES workspace_messages(conversation_id, position) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS workspace_record_order ON workspace_records(kind, position);",
    )
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    conversations: Vec<Value>,
    projects: Vec<Value>,
    memories: Vec<Value>,
    current_conversation_id: Option<String>,
    selected_project_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    revision: i64,
    conversations: Vec<Value>,
    projects: Vec<Value>,
    memories: Vec<Value>,
    conversation_order: Vec<String>,
    project_order: Vec<String>,
    memory_order: Vec<String>,
    current_conversation_id: Option<String>,
    selected_project_id: Option<String>,
}

fn record_id(item: &Value) -> Result<&str, String> {
    item["id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "记录缺少标识".into())
}

fn ids(items: &[Value]) -> Result<Vec<String>, String> {
    items
        .iter()
        .map(|item| record_id(item).map(str::to_owned))
        .collect()
}

impl Workspace {
    fn changes(self, revision: i64) -> Result<Changes, String> {
        Ok(Changes {
            revision,
            conversation_order: ids(&self.conversations)?,
            project_order: ids(&self.projects)?,
            memory_order: ids(&self.memories)?,
            conversations: self.conversations,
            projects: self.projects,
            memories: self.memories,
            current_conversation_id: self.current_conversation_id,
            selected_project_id: self.selected_project_id,
        })
    }
}

fn write_messages(conn: &Connection, id: &str, messages: &[Value]) -> Result<(), String> {
    conn.execute(
        "DELETE FROM workspace_messages WHERE conversation_id=?1 AND position>=?2",
        params![id, messages.len()],
    )
    .map_err(|e| e.to_string())?;
    let mut insert = conn
        .prepare_cached(
            "INSERT INTO workspace_messages VALUES (?1,?2,?3)
         ON CONFLICT(conversation_id, position) DO UPDATE SET data=excluded.data
         WHERE data<>excluded.data",
        )
        .map_err(|e| e.to_string())?;
    for (position, message) in messages.iter().enumerate() {
        if !message.is_object() {
            return Err("会话消息格式错误".into());
        }
        let changed = insert
            .execute(params![id, position, message.to_string()])
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            continue;
        }
        conn.execute(
            "DELETE FROM workspace_attachments WHERE conversation_id=?1 AND message_position=?2",
            params![id, position],
        )
        .map_err(|e| e.to_string())?;
        if let Some(files) = message["metadata"]["attachments"].as_array() {
            for (index, file) in files.iter().enumerate() {
                conn.execute(
                    "INSERT INTO workspace_attachments VALUES (?1,?2,?3,?4)",
                    params![id, position, index, file.to_string()],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

fn sync_records(
    conn: &Connection,
    kind: &str,
    order: &[String],
    changed: Vec<Value>,
) -> Result<(), String> {
    let requested: HashSet<_> = order.iter().map(String::as_str).collect();
    if requested.len() != order.len() {
        return Err(format!("{kind} 记录标识重复"));
    }
    let mut stmt = conn
        .prepare("SELECT id,position FROM workspace_records WHERE kind=?1")
        .map_err(|e| e.to_string())?;
    let existing = stmt
        .query_map([kind], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, usize>(1)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<std::collections::HashMap<_, _>>>()
        .map_err(|e| e.to_string())?;
    for id in existing
        .keys()
        .filter(|id| !requested.contains(id.as_str()))
    {
        if kind == "chat" {
            conn.execute(
                "DELETE FROM workspace_messages WHERE conversation_id=?1",
                [id],
            )
            .map_err(|e| e.to_string())?;
        }
        conn.execute(
            "DELETE FROM workspace_records WHERE kind=?1 AND id=?2",
            params![kind, id],
        )
        .map_err(|e| e.to_string())?;
    }
    for mut item in changed {
        let id = record_id(&item)?.to_owned();
        if !requested.contains(id.as_str()) {
            return Err("记录与列表不一致".into());
        }
        match kind {
            "chat" => {
                let messages = item["messages"].take();
                write_messages(conn, &id, messages.as_array().ok_or("会话缺少消息列表")?)?;
                item.as_object_mut().unwrap().remove("messages");
            }
            "project" if !item["path"].is_string() || !item["name"].is_string() => {
                return Err("项目配置格式错误".into())
            }
            "memory" if !item["title"].is_string() || !item["body"].is_string() => {
                return Err("记忆格式错误".into())
            }
            _ => {}
        }
        conn.execute(
            "INSERT INTO workspace_records(kind,id,position,data) VALUES (?1,?2,-1,?3)
            ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data",
            params![kind, id, item.to_string()],
        )
        .map_err(|e| e.to_string())?;
    }
    for (position, id) in order.iter().enumerate() {
        if existing.get(id) == Some(&position) {
            continue;
        }
        let count = conn
            .execute(
                "UPDATE workspace_records SET position=?1 WHERE kind=?2 AND id=?3",
                params![position, kind, id],
            )
            .map_err(|e| e.to_string())?;
        if count != 1 {
            return Err(format!("{kind} 记录缺失"));
        }
    }
    Ok(())
}

fn revision(conn: &Connection) -> Result<Option<i64>, String> {
    conn.query_row(
        "SELECT revision FROM workspace_state WHERE id=1",
        [],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

fn apply(conn: &Connection, changes: Changes) -> Result<i64, String> {
    if revision(conn)?.unwrap_or(0) != changes.revision {
        return Err("数据已更新，请重新加载后再试".into());
    }
    sync_records(
        conn,
        "chat",
        &changes.conversation_order,
        changes.conversations,
    )?;
    sync_records(conn, "memory", &changes.memory_order, changes.memories)?;
    sync_records(conn, "project", &changes.project_order, changes.projects)?;
    let next = changes.revision + 1;
    conn.execute(
        "INSERT OR REPLACE INTO workspace_state VALUES(1,?1,?2,?3)",
        params![
            next,
            changes.current_conversation_id,
            changes.selected_project_id
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(next)
}

fn read(conn: &Connection) -> Result<Workspace, String> {
    let mut data = Workspace::default();
    (data.current_conversation_id, data.selected_project_id) = conn
        .query_row(
            "SELECT selected_conversation,selected_project FROM workspace_state WHERE id=1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT kind,id,data FROM workspace_records ORDER BY kind,position")
        .map_err(|e| e.to_string())?;
    let mut messages = conn
        .prepare("SELECT data FROM workspace_messages WHERE conversation_id=?1 ORDER BY position")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    for row in rows {
        let (kind, id, raw) = row.map_err(|e| e.to_string())?;
        let mut item: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        if record_id(&item)? != id {
            return Err("数据标识不一致".into());
        }
        match kind.as_str() {
            "chat" => {
                let rows = messages
                    .query_map([id], |row| row.get::<_, String>(0))
                    .map_err(|e| e.to_string())?;
                let mut contents = Vec::new();
                for row in rows {
                    contents.push(
                        serde_json::from_str(&row.map_err(|e| e.to_string())?)
                            .map_err(|e| e.to_string())?,
                    );
                }
                item["messages"] = Value::Array(contents);
                data.conversations.push(item);
            }
            "memory" => data.memories.push(item),
            "project" => data.projects.push(item),
            _ => return Err("未知数据类型".into()),
        }
    }
    Ok(data)
}

#[tauri::command]
pub async fn load_workspace(legacy: Option<Workspace>) -> Result<Option<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = crate::db::get_connection()?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let version = match (revision(&tx)?, legacy) {
            (Some(version), _) => version,
            (None, Some(data)) => apply(&tx, data.changes(0)?)?,
            (None, None) => return Ok(None),
        };
        let data = read(&tx)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Some(json!({"revision":version,"data":data})))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_workspace(changes: Changes) -> Result<i64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = crate::db::get_connection()?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let version = apply(&tx, changes)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(version)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_round_trip_and_conflict_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = crate::db::open_test_connection(dir.path()).unwrap();
        let original = json!({
            "conversations":[{"id":"c","name":"旧会话","messages":[
                {"id":"m","role":"user","content":"hello","metadata":{"attachments":[{"name":"sample.txt","size":30}]}},
                {"id":"r","role":"assistant","content":"你好","toolCalls":[]}
            ]}],
            "projects":[{"id":"p","path":"/example","name":"示例","ideTargets":["codex"]}],
            "memories":[{"id":"a","title":"偏好","body":"中文","source":{"path":"fixture"}}],
            "currentConversationId":"c","selectedProjectId":"p"
        });
        let data: Workspace = serde_json::from_value(original.clone()).unwrap();
        let tx = db.transaction().unwrap();
        assert_eq!(apply(&tx, data.changes(0).unwrap()).unwrap(), 1);
        tx.commit().unwrap();
        drop(db);
        let mut db = crate::db::open_test_connection(dir.path()).unwrap();
        assert_eq!(serde_json::to_value(read(&db).unwrap()).unwrap(), original);
        let count = |conn: &Connection| {
            conn.query_row("SELECT COUNT(*) FROM workspace_attachments", [], |row| {
                row.get::<_, usize>(0)
            })
            .unwrap()
        };
        assert_eq!(count(&db), 1);
        {
            let tx = db.transaction().unwrap();
            assert!(apply(&tx, Workspace::default().changes(0).unwrap()).is_err());
            let mut invalid = Workspace::default().changes(1).unwrap();
            invalid.project_order.push("missing".into());
            assert!(apply(&tx, invalid).is_err());
        }
        assert_eq!(count(&db), 1);
        let mut delta = read(&db).unwrap().changes(1).unwrap();
        delta.projects.clear();
        delta.memories.clear();
        delta.conversations[0]["messages"] = json!([]);
        let tx = db.transaction().unwrap();
        apply(&tx, delta).unwrap();
        tx.commit().unwrap();
        assert_eq!(count(&db), 0);
        assert_eq!(read(&db).unwrap().memories.len(), 1);
    }
}
