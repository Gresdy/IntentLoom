use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opportunity {
    id: String,
    title: String,
    customer: String,
    next_action: String,
    stage: String,
    project_id: Option<String>,
    #[serde(flatten)]
    details: OpportunityDetails,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpportunityDetails {
    #[serde(default)]
    evidence: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reused_pattern: Option<ReusedPattern>,
    #[serde(default)]
    material_names: Vec<String>,
    #[serde(default)]
    material_references: Vec<MaterialReference>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReusedPattern {
    dimension: String,
    text: String,
    project_ids: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
struct MaterialReference {
    dimension: String,
    text: String,
    line: u32,
    file: String,
}

pub(super) fn write_opportunity(
    conn: &Connection,
    item: &Opportunity,
    migrating: bool,
) -> Result<(), String> {
    if item.id.trim().is_empty() || item.title.trim().is_empty() {
        return Err("售前项目标识和名称不能为空".into());
    }
    let details = serde_json::to_string(&item.details).map_err(|error| error.to_string())?;
    conn.execute(
        "INSERT INTO presales_opportunities
         (id, title, customer, next_action, stage, project_id, details_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, customer = excluded.customer,
         next_action = excluded.next_action, stage = excluded.stage, project_id = excluded.project_id,
         details_json = excluded.details_json, updated_at = excluded.updated_at WHERE NOT ?9",
        params![item.id, item.title, item.customer, item.next_action, item.stage, item.project_id,
            details, chrono::Utc::now().timestamp_millis(), migrating],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn load_opportunities(
    conn: &mut Connection,
    legacy: Vec<Opportunity>,
) -> Result<Vec<Opportunity>, String> {
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let migrated: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM workspace_settings WHERE key='presales_migrated')",
            [],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if !migrated && !legacy.is_empty() {
        for item in legacy.iter().rev() {
            write_opportunity(&tx, item, true)?;
        }
        mark_migrated(&tx)?;
    }
    let items = read_opportunities(&tx)?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(items)
}

pub(super) fn mark_migrated(conn: &Connection) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO workspace_settings(key,value) VALUES('presales_migrated','1')",
        [],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn read_opportunities(conn: &Connection) -> Result<Vec<Opportunity>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, title, customer, next_action, stage, project_id, details_json
                  FROM presales_opportunities ORDER BY updated_at DESC, rowid DESC",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let json: String = row.get(6)?;
            let details = serde_json::from_str(&json).map_err(|error| {
                rusqlite::Error::FromSqlConversionFailure(
                    6,
                    rusqlite::types::Type::Text,
                    Box::new(error),
                )
            })?;
            Ok(Opportunity {
                id: row.get(0)?,
                title: row.get(1)?,
                customer: row.get(2)?,
                next_action: row.get(3)?,
                stage: row.get(4)?,
                project_id: row.get(5)?,
                details,
            })
        })
        .map_err(|error| error.to_string())?;
    let items = rows
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    drop(stmt);
    Ok(items)
}

#[tauri::command]
pub async fn list_presales_opportunities(
    legacy: Option<Vec<Opportunity>>,
) -> Result<Vec<Opportunity>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = crate::db::get_connection()?;
        load_opportunities(&mut conn, legacy.unwrap_or_default())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn save_presales_opportunity(opportunity: Opportunity) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = crate::db::get_connection()?;
        write_opportunity(&conn, &opportunity, false)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_migration_and_saves_survive_reopening_without_overwriting_edits() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = || {
            serde_json::from_value::<Opportunity>(serde_json::json!({
                "id": "fixture", "title": "旧项目", "customer": "示例客户",
                "nextAction": "安排演示", "stage": "需求沟通"
            }))
            .unwrap()
        };

        let mut conn = crate::db::open_test_connection(dir.path()).unwrap();
        let mut items = load_opportunities(&mut conn, vec![legacy()]).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].next_action, "安排演示");
        let mut updated = items.pop().unwrap();
        updated.title = "已更新".into();
        updated.project_id = Some("project-1".into());
        updated
            .details
            .evidence
            .insert("solution".into(), "分级告警".into());
        updated.details.material_names.push("复盘.md".into());
        updated.details.material_references.push(MaterialReference {
            dimension: "solution".into(),
            text: "分级告警".into(),
            file: "复盘.md".into(),
            line: 4,
        });
        updated.details.reused_pattern = Some(ReusedPattern {
            dimension: "solution".into(),
            text: "分级告警".into(),
            project_ids: vec!["origin".into()],
        });
        write_opportunity(&conn, &updated, false).unwrap();
        drop(conn);

        let mut reopened = crate::db::open_test_connection(dir.path()).unwrap();
        let items = load_opportunities(&mut reopened, vec![legacy()]).unwrap();
        assert_eq!(items.len(), 1);
        let actual = serde_json::to_value(&items[0]).unwrap();
        let expected = serde_json::to_value(&updated).unwrap();
        assert_eq!(actual, expected);
    }
}
