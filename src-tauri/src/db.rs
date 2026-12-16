use anyhow::{Context, Result};
use rusqlite::Connection;
use std::path::Path;
use std::sync::Mutex;
use tracing::info;

struct Database {
    connection: Mutex<Connection>,
    secret_key: [u8; 32],
}

static DATABASE: std::sync::OnceLock<Database> = std::sync::OnceLock::new();

#[cfg(test)]
pub(crate) fn init_test_database(dir: &Path) -> Result<()> {
    DATABASE
        .set(open_database(dir)?)
        .map_err(|_| anyhow::anyhow!("Test database already initialized"))
}

#[cfg(test)]
pub(crate) fn open_test_connection(dir: &Path) -> Result<Connection> {
    open_database(dir)?
        .connection
        .into_inner()
        .map_err(|_| anyhow::anyhow!("Test database mutex poisoned"))
}

pub fn init() -> Result<()> {
    let dir = dirs::data_local_dir()
        .context("Could not locate the local data directory")?
        .join("intentloom");
    crate::unified::initialize(&dir)?;
    let database = open_database(&dir)
        .with_context(|| format!("Could not initialize the database in {}", dir.display()))?;
    DATABASE
        .set(database)
        .map_err(|_| anyhow::anyhow!("Database already initialized"))?;
    info!("Database initialized in {:?}", dir);
    Ok(())
}

fn open_database(dir: &Path) -> Result<Database> {
    std::fs::create_dir_all(dir).context("Failed to create database directory")?;
    let conn = Connection::open(dir.join("intentloom.sqlite3")).context("Failed to open database")?;

    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            file_path TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS workspace_prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS workspace_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS experts (
            id TEXT PRIMARY KEY,
            project_id TEXT,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            system_prompt TEXT NOT NULL DEFAULT '',
            color TEXT NOT NULL DEFAULT '#6366f1',
            enabled INTEGER NOT NULL DEFAULT 1,
            is_template INTEGER NOT NULL DEFAULT 0,
            department TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            skills TEXT,
            mcp_servers TEXT,
            knowledge_base TEXT,
            avatar TEXT,
            model TEXT,
            is_active INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS pending_permissions (
            id TEXT PRIMARY KEY,
            tool TEXT NOT NULL,
            args TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS presales_opportunities (
            id TEXT PRIMARY KEY NOT NULL,
            title TEXT NOT NULL,
            customer TEXT NOT NULL,
            next_action TEXT NOT NULL,
            stage TEXT NOT NULL,
            project_id TEXT,
            details_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        -- ── Knowledge Base (本地 RAG) ─────────────────────────────────────
        -- 每个 knowledge_base 是一组文档 + 一个向量索引 + 一份嵌入配置。
        -- 文档 (kb_documents) 与切片 (kb_chunks) 1:N；切片单独存向量，
        -- 检索时把 kb_id 下的所有 chunks 加载到内存做 cosine 排序。
        -- v1 没有接 sqlite-vec，embedding 用 JSON 文本存；chunk 量级
        -- 在 ~万级以内都能扛得住，v2 再换 HNSW / sqlite-vec。
        CREATE TABLE IF NOT EXISTS knowledge_bases (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            provider TEXT NOT NULL DEFAULT 'openai',
            api_base TEXT NOT NULL DEFAULT 'https://api.openai.com/v1',
            api_key TEXT NOT NULL DEFAULT '',
            embed_model TEXT NOT NULL DEFAULT 'text-embedding-3-small',
            chunk_size INTEGER NOT NULL DEFAULT 500,
            chunk_overlap INTEGER NOT NULL DEFAULT 50,
            top_k INTEGER NOT NULL DEFAULT 5,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS kb_documents (
            id TEXT PRIMARY KEY,
            kb_id TEXT NOT NULL,
            name TEXT NOT NULL,
            source_path TEXT NOT NULL DEFAULT '',
            mime_type TEXT NOT NULL DEFAULT 'text/plain',
            size_bytes INTEGER NOT NULL DEFAULT 0,
            char_count INTEGER NOT NULL DEFAULT 0,
            chunk_count INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            error TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_kb_documents_kb ON kb_documents(kb_id);

        CREATE TABLE IF NOT EXISTS kb_chunks (
            id TEXT PRIMARY KEY,
            kb_id TEXT NOT NULL,
            doc_id TEXT NOT NULL,
            ord INTEGER NOT NULL,
            content TEXT NOT NULL,
            embedding TEXT NOT NULL,
            char_start INTEGER NOT NULL DEFAULT 0,
            char_end INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE,
            FOREIGN KEY (doc_id) REFERENCES kb_documents(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb ON kb_chunks(kb_id);
        CREATE INDEX IF NOT EXISTS idx_kb_chunks_doc ON kb_chunks(doc_id);

        CREATE TABLE IF NOT EXISTS kb_qa_history (
            id TEXT PRIMARY KEY,
            kb_id TEXT NOT NULL,
            question TEXT NOT NULL,
            answer TEXT NOT NULL,
            citations TEXT NOT NULL DEFAULT '[]',
            cli TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_kb_qa_history_kb ON kb_qa_history(kb_id, created_at);
        ",
    )
    .context("Failed to create database tables")?;

    conn.execute_batch(
        "\
        CREATE TABLE IF NOT EXISTS product_changes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            path TEXT,
            summary TEXT,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pc_conv ON product_changes(conversation_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_pc_agent ON product_changes(agent_id);
        CREATE INDEX IF NOT EXISTS idx_pc_kind ON product_changes(kind);
        ",
    )
    .context("Failed to create product_changes table")?;

    migrate_experts(&conn).context("Failed to migrate experts schema")?;

    // Idempotent column-level migration for the `prompts` table. Older
    // installs only have id / name / content / created_at; the
    // Settings -> Prompts panel now reads description / enabled /
    // updated_at, so without these ALTERs the SELECT errors on every
    // refresh. Mirrors the experts migration above.
    {
        let mut stmt = conn
            .prepare("PRAGMA table_info(workspace_prompts)")
            .context("Failed to inspect prompts schema")?;
        let cols: std::collections::HashSet<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .context("Failed to query prompts schema")?
            .collect::<rusqlite::Result<_>>()
            .context("Failed to decode prompts schema")?;
        drop(stmt);
        let needed: &[(&str, &str)] = &[
            ("description", "TEXT NOT NULL DEFAULT ''"),
            ("enabled", "INTEGER NOT NULL DEFAULT 0"),
            ("updated_at", "TEXT"),
        ];
        let transaction = conn.unchecked_transaction()?;
        for (col, decl) in needed {
            if !cols.contains(*col) {
                transaction
                    .execute(&format!("ALTER TABLE workspace_prompts ADD COLUMN {col} {decl}"), [])
                    .with_context(|| format!("Failed to add prompts column {col}"))?;
            }
        }
        transaction.commit().context("Failed to migrate prompts schema")?;
    }

    crate::commands::workspace::initialize(&conn)?;
    let secret_key = {
        let mut stmt = conn
            .prepare("SELECT id, api_key FROM knowledge_bases WHERE api_key <> ''")
            .context("Failed to inspect knowledge base credentials")?;
        let credentials = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .context("Failed to read knowledge base credentials")?
            .collect::<Result<Vec<_>, _>>()
            .context("Failed to decode knowledge base credentials")?;
        drop(stmt);

        let key_path = dir.join(".secret.key");
        if !key_path.try_exists()? && credentials.iter().any(|(_, value)| crate::skills::core::crypto::is_encrypted(value)) {
            anyhow::bail!("The database encryption key is missing. Restore {} from a backup.", key_path.display());
        }
        let secret_key = crate::skills::core::crypto::load_or_create_key(&key_path)
            .context("Failed to initialize database encryption key")?;
        let transaction = conn.unchecked_transaction()?;
        for (id, api_key) in credentials {
            if crate::skills::core::crypto::is_encrypted(&api_key) {
                continue;
            }
            let encrypted = crate::skills::core::crypto::encrypt(&secret_key, &api_key)
                .context("Failed to encrypt existing knowledge base credential")?;
            transaction.execute(
                "UPDATE knowledge_bases SET api_key = ?1 WHERE id = ?2",
                rusqlite::params![encrypted, id],
            )
            .context("Failed to migrate knowledge base credential")?;
        }
        transaction.commit().context("Failed to migrate knowledge base credentials")?;
        secret_key
    };

    recover_interrupted_imports(&conn).context("Failed to recover interrupted knowledge base imports")?;

    Ok(Database {
        connection: Mutex::new(conn),
        secret_key,
    })
}

fn recover_interrupted_imports(conn: &Connection) -> rusqlite::Result<()> {
    let transaction = conn.unchecked_transaction()?;
    transaction.execute(
        "DELETE FROM kb_chunks WHERE doc_id IN (SELECT id FROM kb_documents WHERE status = 'ingesting')",
        [],
    )?;
    transaction.execute(
        "UPDATE kb_documents SET status = 'failed', error = 'Import interrupted. Select the file again to retry.', chunk_count = 0 WHERE status = 'ingesting'",
        [],
    )?;
    transaction.commit()
}

fn database() -> Result<&'static Database, String> {
    DATABASE.get().ok_or_else(|| "IntentLoom database is unavailable".to_string())
}

pub fn encrypt_secret(value: &str) -> Result<String, String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    let key = &database()?.secret_key;
    crate::skills::core::crypto::encrypt(key, value).map_err(|error| error.to_string())
}

pub fn decrypt_secret(value: &str) -> Result<String, String> {
    if value.is_empty() {
        return Ok(String::new());
    }
    if !crate::skills::core::crypto::is_encrypted(value) {
        return Ok(value.to_string());
    }
    let key = &database()?.secret_key;
    crate::skills::core::crypto::decrypt(key, value).map_err(|error| error.to_string())
}

pub fn get_connection() -> Result<std::sync::MutexGuard<'static, Connection>, String> {
    Ok(lock_connection(&database()?.connection))
}

fn lock_connection(connection: &Mutex<Connection>) -> std::sync::MutexGuard<'_, Connection> {
    // SQLite remains usable after a Rust panic unwinds and releases the guard.
    connection
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn migrate_experts(conn: &Connection) -> rusqlite::Result<()> {
    let columns: std::collections::HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(experts)")?;
        let rows = stmt.query_map([], |row| row.get(1))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let transaction = conn.unchecked_transaction()?;
    for (name, declaration) in [
        ("project_id", "TEXT"), ("description", "TEXT NOT NULL DEFAULT ''"),
        ("system_prompt", "TEXT NOT NULL DEFAULT ''"), ("color", "TEXT NOT NULL DEFAULT '#6366f1'"),
        ("enabled", "INTEGER NOT NULL DEFAULT 1"), ("is_template", "INTEGER NOT NULL DEFAULT 0"),
        ("department", "TEXT"), ("sort_order", "INTEGER NOT NULL DEFAULT 0"),
        ("skills", "TEXT"), ("mcp_servers", "TEXT"), ("knowledge_base", "TEXT"),
        ("avatar", "TEXT"), ("model", "TEXT"), ("is_active", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !columns.contains(name) {
            transaction.execute(&format!("ALTER TABLE experts ADD COLUMN {name} {declaration}"), [])?;
        }
    }
    transaction.commit()
}

#[cfg(test)]
#[test]
fn legacy_experts_keep_existing_rows_after_migration() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE experts(id TEXT PRIMARY KEY, name TEXT); INSERT INTO experts VALUES ('1','Saved');").unwrap();
    migrate_experts(&conn).unwrap();
    migrate_experts(&conn).unwrap();
    let row = conn.query_row("SELECT name, enabled, is_active, sort_order FROM experts", [], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?))
    }).unwrap();
    assert_eq!(row, ("Saved".into(), 1, 0, 0));
}

#[cfg(test)]
#[test]
fn database_startup_errors_preserve_the_secret_and_existing_data() {
    let path = tempfile::tempdir().unwrap();
    let db_dir = path.path();
    let db = open_database(db_dir).unwrap();
    let conn = db.connection.lock().unwrap();
    conn.execute(
        "INSERT INTO knowledge_bases (id, name, api_key) VALUES ('kb', 'Documents', 'enc:v1:test')",
        [],
    ).unwrap();
    drop(conn);
    drop(db);

    let secret = db_dir.join(".secret.key");
    std::fs::remove_file(&secret).unwrap();
    let result = open_database(db_dir);
    assert!(format!("{:#}", result.err().unwrap()).contains("encryption key is missing"));
    assert!(!secret.exists());
    std::fs::write(&secret, b"broken").unwrap();
    assert!(open_database(db_dir).is_err());
    assert_eq!(std::fs::read(&secret).unwrap(), b"broken");
    let conn = Connection::open(db_dir.join("intentloom.sqlite3")).unwrap();
    let count: i32 = conn.query_row("SELECT COUNT(*) FROM knowledge_bases", [], |row| row.get(0)).unwrap();
    assert_eq!(count, 1);
}

#[cfg(test)]
#[test]
fn restarting_marks_partial_imports_failed_and_keeps_ready_chunks() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE kb_documents(id TEXT, status TEXT, error TEXT, chunk_count INTEGER);
         CREATE TABLE kb_chunks(doc_id TEXT);
         INSERT INTO kb_documents VALUES ('partial', 'ingesting', NULL, 2), ('done', 'ready', NULL, 1);
         INSERT INTO kb_chunks VALUES ('partial'), ('partial'), ('done');",
    ).unwrap();
    recover_interrupted_imports(&conn).unwrap();
    let status: String = conn.query_row("SELECT status FROM kb_documents WHERE id = 'partial'", [], |row| row.get(0)).unwrap();
    assert_eq!(status, "failed");
    let chunk: String = conn.query_row("SELECT doc_id FROM kb_chunks", [], |row| row.get(0)).unwrap();
    assert_eq!(chunk, "done");
}

#[cfg(test)]
#[test]
fn poisoned_database_connection_recovers_instead_of_failing_forever() {
    let connection = Mutex::new(Connection::open_in_memory().unwrap());
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _guard = connection.lock().unwrap();
        panic!("test panic while the lock is held");
    }));
    // The mutex is poisoned, but the connection is still valid. Locking
    // must succeed — otherwise a single panic would disable every
    // `get_connection()` call site for the rest of the process lifetime
    // (the `OnceLock` holding the connection is never recreated).
    let guard = lock_connection(&connection);
    assert!(guard.query_row("SELECT 1", [], |row| row.get::<_, i32>(0)).is_ok());
}
