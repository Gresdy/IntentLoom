//! First launch builds a separate file. A failed migration never replaces a source.
use anyhow::{ensure, Context, Result};
use rusqlite::{backup::Backup, Connection, OpenFlags};
use std::path::{Path, PathBuf};

pub const PROVIDER_TABLES: &[&str] = &[
    "providers",
    "provider_endpoints",
    "mcp_servers",
    "prompts",
    "skills",
    "skill_repos",
    "settings",
    "proxy_config",
    "provider_health",
    "proxy_request_logs",
    "model_pricing",
    "stream_check_logs",
    "proxy_live_backup",
    "usage_daily_rollups",
    "session_log_sync",
];
pub const SKILL_TABLES: &[&str] = &[
    "managed_skills",
    "skill_targets",
    "discovered_skills",
    "skill_settings",
    "skillssh_cache",
    "scenarios",
    "scenario_skills",
    "scenario_skill_tools",
    "active_scenario",
    "skill_projects",
    "skill_tags",
    "audit_log",
];
const FILE: &str = "intentloom.sqlite3";

pub fn path() -> Result<PathBuf> {
    Ok(dirs::data_local_dir()
        .context("无法定位应用数据目录")?
        .join("intentloom")
        .join(FILE))
}

pub fn initialize(dir: &Path) -> Result<()> {
    consolidate(
        dir,
        &crate::cc_switch::config::get_app_config_dir().join("cc-switch.db"),
        &crate::skills::central_repo::db_path(),
    )
}

fn snapshot(path: &Path, target: &mut Connection) -> Result<()> {
    if path.try_exists()? {
        let source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        Backup::new(&source, target)?.run_to_completion(
            256,
            std::time::Duration::from_millis(2),
            None,
        )?;
    }
    Ok(())
}

fn exists(db: &Connection, name: &str) -> rusqlite::Result<bool> {
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1")?
        .exists([name])
}

fn rename(conn: &Connection, pairs: &[(&str, &str)]) -> Result<()> {
    for (old, new) in pairs {
        if exists(conn, old)? {
            conn.execute_batch(&format!("ALTER TABLE {old} RENAME TO {new}"))?;
        }
    }
    Ok(())
}

fn consolidate(dir: &Path, providers: &Path, skills: &Path) -> Result<()> {
    let target = dir.join(FILE);
    if target.try_exists()? {
        let db = Connection::open_with_flags(&target, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        ensure!(
            exists(&db, "intentloom_versions")?,
            "统一数据库缺少迁移标记"
        );
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    let stage = tempfile::NamedTempFile::new_in(dir)?;
    let mut db = Connection::open(stage.path())?;
    snapshot(&dir.join("intentloom.db"), &mut db)?;
    db.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=OFF;")?;
    rename(
        &db,
        &[
            ("settings", "workspace_settings"),
            ("prompts", "workspace_prompts"),
            ("mcp_servers", "workspace_mcp_servers"),
        ],
    )?;
    let mut provider = Connection::open_in_memory()?;
    snapshot(providers, &mut provider)?;
    use crate::cc_switch::database::Database;
    Database::create_tables_on_conn(&provider).map_err(|e| anyhow::anyhow!("{e}"))?;
    Database::apply_schema_migrations_on_conn(&provider).map_err(|e| anyhow::anyhow!("{e}"))?;
    let mut skill = Connection::open_in_memory()?;
    snapshot(skills, &mut skill)?;
    rename(
        &skill,
        &[
            ("settings", "skill_settings"),
            ("projects", "skill_projects"),
            ("skills", "managed_skills"),
        ],
    )?;
    crate::skills::core::migrations::run_migrations(&skill)?;
    let tx = db.transaction()?;
    for (source, allowed) in [(&provider, PROVIDER_TABLES), (&skill, SKILL_TABLES)] {
        let mut stmt = source.prepare(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'",
        )?;
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            let name = row?;
            ensure!(
                allowed.contains(&name.as_str()),
                "未知表 {name}，保留原库并中止合并"
            );
        }
        copy_tables(source, &tx, allowed)?;
    }
    // Provider migrations own user_version. Skills have their own version counter.
    tx.pragma_update(None, "user_version", version(&provider)?)?;
    tx.execute_batch(
        "CREATE TABLE intentloom_versions(module TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    )?;
    tx.execute(
        "INSERT INTO intentloom_versions VALUES ('skills',?1)",
        [version(&skill)?],
    )?;
    ensure!(
        tx.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok",
        "数据库完整性检查失败"
    );
    ensure!(
        !tx.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "数据库存在无效外键"
    );
    tx.commit()?;
    db.close().map_err(|(_, e)| e)?;
    stage.persist_noclobber(target)?;
    Ok(())
}

pub fn version(db: &Connection) -> rusqlite::Result<i32> {
    db.pragma_query_value(None, "user_version", |r| r.get(0))
}

// Copy only explicitly owned tables, including indexes and AUTOINCREMENT counters.
// The caller supplies a transaction on the destination and a consistent source.
pub fn copy_tables(src: &Connection, dst: &Connection, tables: &[&str]) -> Result<()> {
    let mut ddl=src.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name=?1 AND sql IS NOT NULL AND type IN ('table','index','trigger') ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END")?;
    for &table in tables {
        let mut defs = ddl.query_map([table], |row| row.get::<_, String>(0))?;
        let Some(create) = defs.next() else { continue };
        dst.execute_batch(&create?)?;
        let mut select = src.prepare(&format!("SELECT * FROM {table}"))?;
        let n = select.column_count();
        let args = vec!["?"; n].join(",");
        let mut insert = dst.prepare(&format!("INSERT INTO {table} VALUES ({args})"))?;
        let mut rows = select.query([])?;
        let mut count = 0i64;
        while let Some(row) = rows.next()? {
            for i in 0..n {
                insert.raw_bind_parameter(i + 1, rusqlite::types::ToSqlOutput::Borrowed(row.get_ref(i)?))?;
            }
            insert.raw_execute()?;
            count += 1;
        }
        ensure!(
            dst.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))?
                == count,
            "{table} 行数不匹配"
        );
        for sql in defs {
            dst.execute_batch(&sql?)?;
        }
        if exists(src, "sqlite_sequence")? && exists(dst, "sqlite_sequence")? {
            if let Ok(seq) = src.query_row(
                "SELECT seq FROM sqlite_sequence WHERE name=?1",
                [table],
                |r| r.get::<_, i64>(0),
            ) {
                dst.execute("DELETE FROM sqlite_sequence WHERE name=?1", [table])?;
                dst.execute(
                    "INSERT INTO sqlite_sequence(name,seq) VALUES (?1,?2)",
                    rusqlite::params![table, seq],
                )?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cc_switch::database::Database;

    #[test]
    fn merge_preserves_namespaces_versions_and_sync_boundary() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let dir = tmp.path();
        let cc = dir.join("config.db");
        let skills = dir.join("skills.db");
        let workspace = dir.join("intentloom.db");
        Connection::open(&workspace)?.execute_batch(
            "CREATE TABLE settings(key TEXT,value TEXT);
            INSERT INTO settings VALUES('same','workspace-only');",
        )?;
        let p = Connection::open(&cc)?;
        Database::create_tables_on_conn(&p).unwrap();
        Database::apply_schema_migrations_on_conn(&p).unwrap();
        p.execute_batch("INSERT INTO settings VALUES('same','provider-only')")?;
        let s = Connection::open(&skills)?;
        crate::skills::core::migrations::run_migrations(&s)?;
        s.execute_batch("ALTER TABLE managed_skills RENAME TO skills; ALTER TABLE skill_settings RENAME TO settings;
            ALTER TABLE skill_projects RENAME TO projects; INSERT INTO settings VALUES('same','skill-only')")?;
        consolidate(dir, &cc, &skills)?;
        let db = Connection::open(dir.join(FILE))?;
        crate::skills::core::migrations::run_migrations(&db)?;
        assert_eq!(version(&db)?, version(&p)?);
        for (table, value) in [
            ("workspace_settings", "workspace-only"),
            ("settings", "provider-only"),
            ("skill_settings", "skill-only"),
        ] {
            assert_eq!(
                db.query_row(
                    &format!("SELECT value FROM {table} WHERE key='same'"),
                    [],
                    |r| r.get::<_, String>(0)
                )?,
                value
            );
        }
        assert!(exists(&s, "skills")?);
        db.execute_batch("UPDATE workspace_settings SET value='new-workspace'")?;
        consolidate(dir, &cc, &skills)?;
        let provider = Database {
            conn: std::sync::Mutex::new(db),
        };
        let sql = provider.export_sql_string_for_sync().unwrap();
        assert!(sql.contains("provider-only"));
        assert!(!sql.contains("skill-only") && !sql.contains("new-workspace"));
        Ok(())
    }

    #[test]
    fn fresh_install_creates_both_module_schemas() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let missing = dir.path().join("absent.db");
        consolidate(dir.path(), &missing, &missing)?;
        let db = Connection::open(dir.path().join(FILE))?;
        for table in PROVIDER_TABLES.iter().chain(SKILL_TABLES) {
            assert!(exists(&db, table)?, "missing {table}");
        }
        assert_eq!(version(&db)?, crate::cc_switch::database::SCHEMA_VERSION);
        Ok(())
    }

    #[test]
    fn invalid_source_never_publishes_target() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let bad = dir.path().join("bad.db");
        std::fs::write(&bad, "invalid SQLite")?;
        assert!(consolidate(dir.path(), &bad, &bad).is_err());
        assert!(!dir.path().join(FILE).exists());
        Ok(())
    }

    #[test]
    #[ignore = "requires isolated source snapshots"]
    fn verify_snapshot_merge() -> Result<()> {
        let dir = PathBuf::from(std::env::var("INTENTLOOM_MIGRATION_FIXTURE")?);
        consolidate(
            &dir,
            &dir.join("cc-switch.db"),
            &dir.join("skills-manager.db"),
        )
    }
}
