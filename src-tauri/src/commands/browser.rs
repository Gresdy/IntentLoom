use anyhow::{bail, Context, Result};
use rusqlite::{types::ValueRef, Connection, OpenFlags};
use serde::Serialize;
use serde_json::{json, Value};

fn open() -> Result<Connection> {
    let path = crate::unified::path()?;
    Ok(
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .context("数据库尚未初始化或无法读取")?,
    )
}

#[derive(Serialize)]
pub struct Column {
    name: String,
    kind: String,
    required: bool,
    default: Option<String>,
    pk: i32,
    masked: bool,
}

#[derive(Serialize)]
pub struct Table {
    name: String,
    ddl: String,
    group: &'static str,
    columns: Vec<Column>,
}

fn catalog(db: &Connection) -> Result<Vec<Table>> {
    let mut stmt = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name")?;
    let mut fields = db.prepare("SELECT name,type,\"notnull\",dflt_value,pk FROM pragma_table_xinfo(?1) WHERE hidden != 1 ORDER BY cid")?;
    let mut tables = Vec::new();
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let name: String = row.get(0)?;
        let columns = fields
            .query_map([&name], |field| {
                let col: String = field.get(0)?;
                let key = col.to_lowercase();
                let masked = [
                    "password",
                    "secret",
                    "api_key",
                    "access_token",
                    "refresh_token",
                    "auth_token",
                    "private_key",
                ]
                .iter()
                .any(|s| key.contains(s))
                    || matches!(
                        key.as_str(),
                        "settings_config" | "server_config" | "original_config" | "token"
                    )
                    || (name.ends_with("settings") && key == "value")
                    || (name == "providers" && key == "meta");
                Ok(Column {
                    name: col,
                    kind: field.get(1)?,
                    required: field.get(2)?,
                    default: field.get(3)?,
                    pk: field.get(4)?,
                    masked,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        tables.push(Table {
            group: if crate::unified::PROVIDER_TABLES.contains(&name.as_str()) {
                "供应商"
            } else if crate::unified::SKILL_TABLES.contains(&name.as_str()) {
                "技能"
            } else {
                "工作区"
            },
            name,
            ddl: row.get(1)?,
            columns,
        });
    }
    Ok(tables)
}

#[tauri::command]
pub async fn database_catalog() -> Result<Vec<Table>, String> {
    open()
        .and_then(|db| catalog(&db))
        .map_err(|e| format!("{e:#}"))
}

fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn cell(row: &rusqlite::Row<'_>, i: usize) -> rusqlite::Result<Value> {
    Ok(match row.get_ref(i)? {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(v) => json!(v.to_string()),
        ValueRef::Real(v) => json!(v.to_string()),
        ValueRef::Text(v) => json!(String::from_utf8_lossy(v)),
        ValueRef::Blob(v) => json!(format!("[BLOB · {} 字节]", v.len())),
    })
}

fn read(
    db: &mut Connection,
    table: &str,
    field: Option<&str>,
    query: &str,
    page: u32,
) -> Result<Value> {
    let tx = db.transaction()?;
    let info = catalog(&tx)?
        .into_iter()
        .find(|t| t.name == table)
        .context("数据表不存在")?;
    let mut filters = Vec::new();
    let mut projections = Vec::new();
    let mut order = Vec::new();
    for c in &info.columns {
        let id = quote(&c.name);
        if c.pk > 0 {
            order.push((c.pk, id.clone()));
        }
        if c.masked {
            projections.push("'••••••'".to_string());
            continue;
        }
        if field.is_none() || field == Some(&c.name) {
            filters.push(format!("instr(lower(CAST({id} AS TEXT)),lower(?1))>0"));
        }
        projections.push(id);
    }
    if field.is_some() && filters.is_empty() {
        bail!("字段不可搜索")
    }
    let predicate = if query.is_empty() {
        "?1 = ''".to_owned()
    } else if filters.is_empty() {
        "?1 IS NULL".to_owned()
    } else {
        filters.join(" OR ")
    };
    let from = format!("FROM {} WHERE {predicate}", quote(table));
    let total: i64 = tx.query_row(&format!("SELECT count(*) {from}"), [query], |r| r.get(0))?;
    order.sort();
    let sort = if order.is_empty() {
        "rowid".to_string()
    } else {
        order
            .into_iter()
            .map(|(_, id)| id)
            .collect::<Vec<_>>()
            .join(",")
    };
    let mut stmt = tx.prepare(&format!(
        "SELECT {} {from} ORDER BY {sort} LIMIT 25 OFFSET ?2",
        projections.join(",")
    ))?;
    let rows = stmt
        .query_map(rusqlite::params![query, i64::from(page) * 25], |row| {
            (0..info.columns.len())
                .map(|i| cell(row, i))
                .collect::<rusqlite::Result<Vec<_>>>()
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"total":total,"rows":rows}))
}

#[tauri::command]
pub async fn database_rows(
    table: String,
    field: Option<String>,
    query: String,
    page: u32,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        open()
            .and_then(|mut db| read(&mut db, &table, field.as_deref(), &query, page))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn browse_literal_and_masked_fields() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE sample(id INTEGER PRIMARY KEY, title TEXT, api_key TEXT); INSERT INTO sample VALUES(1,'测试%_Test','private'),(2,NULL,'hidden');").unwrap();
    assert_eq!(
        read(&mut db, "sample", Some("title"), "%_test", 0).unwrap()["rows"],
        json!([["1", "测试%_Test", "••••••"]])
    );
    assert_eq!(
        read(&mut db, "sample", None, "private", 0).unwrap()["total"],
        0
    );
    assert!(read(&mut db, "sample; DROP TABLE sample", None, "", 0).is_err());
    assert!(read(&mut db, "sample", Some("api_key"), "", 0).is_err());
    assert_eq!(
        read(&mut db, "sample", None, "", 0).unwrap()["rows"][1][1],
        Value::Null
    );
}

// One result per record, even when several columns match. Keep large text
// (including workspace snapshots) out of IPC until the user opens a record.
fn search(db: &mut Connection, query: &str, only: Option<&str>, page: u32) -> Result<Value> {
    let term = query.trim();
    if term.is_empty() || term.chars().count() > 256 {
        bail!("请输入 1 至 256 个字符")
    }
    let pattern = regex::RegexBuilder::new(&regex::escape(term))
        .case_insensitive(true)
        .build()?;
    let tx = db.transaction()?;
    let mut hits = Vec::new();
    let mut groups = Vec::new();
    let mut total = 0u64;
    let start = u64::from(page) * 20;
    for table in catalog(&tx)? {
        if only.is_some_and(|name| name != table.name) {
            continue;
        }
        let before = total;
        let names: Vec<_> = table
            .columns
            .iter()
            .filter(|c| pattern.is_match(&c.name))
            .map(|c| &c.name)
            .collect();
        if pattern.is_match(&table.name) || !names.is_empty() {
            if (start..start + 20).contains(&total) {
                hits.push(
                    json!({"table":table.name,"group":table.group,"fields":names,"schema":table}),
                );
            }
            total += 1;
        }
        let fields: Vec<_> = table.columns.iter().filter(|c| !c.masked).collect();
        if !fields.is_empty() {
            let columns = fields
                .iter()
                .map(|c| quote(&c.name))
                .collect::<Vec<_>>()
                .join(",");
            let mut stmt = tx.prepare(&format!(
                "SELECT _rowid_,{columns} FROM {} ORDER BY _rowid_",
                quote(&table.name)
            ))?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let visible = (start..start + 20).contains(&total);
                let mut matched = Vec::new();
                let mut snippet = None;
                for (i, c) in fields.iter().enumerate() {
                    use std::borrow::Cow;
                    let text = match row.get_ref(i + 1)? {
                        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes),
                        ValueRef::Integer(v) => Cow::Owned(v.to_string()),
                        ValueRef::Real(v) => Cow::Owned(v.to_string()),
                        _ => continue,
                    };
                    if let Some(m) = pattern.find(&text) {
                        if !visible {
                            total += 1;
                            break;
                        }
                        matched.push(&c.name);
                        snippet.get_or_insert_with(|| {
                            let head = &text[..m.start()];
                            let tail = &text[m.end()..];
                            let left = head.char_indices().rev().nth(39).map_or(0, |(i, _)| i);
                            let right = tail.char_indices().nth(80).map_or(tail.len(), |(i, _)| i);
                            json!([
                                format!("{}{}", if left > 0 { "…" } else { "" }, &head[left..]),
                                m.as_str(),
                                format!(
                                    "{}{}",
                                    &tail[..right],
                                    if right < tail.len() { "…" } else { "" }
                                )
                            ])
                        });
                    }
                }
                if let Some(parts) = snippet {
                    let id = row.get::<_, i64>(0)?.to_string();
                    hits.push(json!({"table":table.name,"group":table.group,"fields":matched,"id":id,"snippet":parts}));
                    total += 1;
                }
            }
        }
        if total > before {
            groups.push(json!({"name":table.name,"count":total-before}));
        }
    }
    Ok(json!({"total":total,"hits":hits,"groups":groups}))
}

#[tauri::command]
pub async fn database_search(
    query: String,
    table: Option<String>,
    page: u32,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        open()
            .and_then(|mut db| search(&mut db, &query, table.as_deref(), page))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn record(db: &Connection, table: &str, id: &str) -> Result<Value> {
    let info = catalog(db)?
        .into_iter()
        .find(|t| t.name == table)
        .context("数据表不存在")?;
    let cols = info
        .columns
        .iter()
        .map(|c| {
            if c.masked {
                "'••••••'".to_string()
            } else {
                quote(&c.name)
            }
        })
        .collect::<Vec<_>>()
        .join(",");
    Ok(db
        .query_row(
            &format!("SELECT {cols} FROM {} WHERE _rowid_=?1", quote(table)),
            [id.parse::<i64>()?],
            |row| {
                let mut values = Vec::new();
                for (i, c) in info.columns.iter().enumerate() {
                    values.push(json!({"name":c.name,"value":cell(row,i)?}));
                }
                Ok(Value::Array(values))
            },
        )
        .context("记录已变化，请重新搜索")?)
}

#[tauri::command]
pub async fn database_record(table: String, id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        open()
            .and_then(|db| record(&db, &table, &id))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn global_search_covers_schema_values_and_pages() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE notes(title TEXT,body TEXT,api_key TEXT);
    INSERT INTO notes VALUES('中文%_TeSt','内容%_test','hidden');
    CREATE TABLE tasks(note TEXT);
    WITH RECURSIVE nums(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM nums WHERE x<23) INSERT INTO tasks SELECT '%_test'||x FROM nums;").unwrap();
    let results = search(&mut db, "%_test", None, 0).unwrap();
    assert_eq!(results["total"], 24);
    assert_eq!(results["hits"][0]["fields"], json!(["title", "body"]));
    assert_eq!(results["hits"][0]["snippet"], json!(["中文", "%_TeSt", ""]));
    assert_eq!(
        search(&mut db, "%_test", None, 1).unwrap()["hits"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    assert_eq!(search(&mut db, "note", None, 0).unwrap()["total"], 2);
    assert_eq!(search(&mut db, "hidden", None, 0).unwrap()["total"], 0);
    assert_eq!(
        search(&mut db, "中文", Some("tasks"), 0).unwrap()["total"],
        0
    );
    assert_eq!(record(&db, "notes", "1").unwrap()[2]["value"], "••••••");
    assert!(record(&db, "notes; DROP TABLE tasks", "1").is_err());
}

fn inspect(db: &Connection) -> Result<Value> {
    let mut tables = Vec::new();
    let mut size=db.prepare("SELECT coalesce(sum(pgsize),0) FROM dbstat WHERE name IN (SELECT name FROM sqlite_schema WHERE tbl_name=?1)")?;
    let mut refs =
        db.prepare("SELECT \"from\",\"table\",\"to\" FROM pragma_foreign_key_list(?1)")?;
    for t in catalog(db)? {
        let bytes: i64 = size.query_row([&t.name], |r| r.get(0))?;
        let links = refs
            .query_map([&t.name], |r| {
                Ok(format!(
                    "{} → {}.{}",
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?
                        .unwrap_or_else(|| "主键".into())
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        tables.push(json!({"name":t.name,"bytes":bytes,"links":links}));
    }
    tables.sort_by_key(|v| std::cmp::Reverse(v["bytes"].as_i64()));
    Ok(json!(tables))
}

#[tauri::command]
pub async fn database_inspect() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        open()
            .and_then(|db| inspect(&db))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn backup(db: &Connection, path: &std::path::Path) -> Result<()> {
    ensure_new_backup_path(path)?;
    let temp = tempfile::NamedTempFile::new_in(path.parent().context("无效目录")?)?;
    {
        let mut out = Connection::open(temp.path())?;
        rusqlite::backup::Backup::new(db, &mut out)?.run_to_completion(
            256,
            std::time::Duration::from_millis(10),
            None,
        )?;
        out.execute_batch("PRAGMA journal_mode=DELETE;")?;
        if out.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? != "ok" {
            bail!("快照校验失败")
        }
    }
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path)?;
    Ok(())
}
fn ensure_new_backup_path(path: &std::path::Path) -> Result<()> {
    if path.extension().and_then(|v| v.to_str()) != Some("sqlite3") || path.try_exists()? {
        bail!("请使用未占用的 .sqlite3 文件名")
    }
    Ok(())
}
#[tauri::command]
pub async fn database_backup(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_title("保存全库快照")
            .set_file_name(format!(
                "IntentLoom-{}.sqlite3",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .add_filter("SQLite", &["sqlite3"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        open()
            .and_then(|db| backup(&db, &path))
            .map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn snapshot_contains_tables_and_relationships() -> Result<()> {
    let db = Connection::open_in_memory()?;
    db.execute_batch("CREATE TABLE parent(id INTEGER PRIMARY KEY); CREATE TABLE child(p INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES(4); INSERT INTO child VALUES(4)")?;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("copy.sqlite3");
    backup(&db, &path)?;
    assert!(backup(&db, &path).is_err());
    let copy = Connection::open(path)?;
    let data = inspect(&copy)?;
    assert!(data[0]["bytes"].as_i64().unwrap() > 0);
    assert!(data.to_string().contains("parent.id"));
    assert_eq!(
        copy.query_row("SELECT p FROM child", [], |r| r.get::<_, i64>(0))?,
        4
    );
    Ok(())
}
