// Knowledge Base / Local RAG (v1)
// 本地 RAG 最小闭环：KB CRUD + 文档解析/切片/嵌入 + 检索 + 问答 prompt 构造。

use crate::db::get_connection;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::command;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

// ── 类型 ────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeBase {
    pub id: String,
    pub name: String,
    pub description: String,
    pub provider: String,
    pub api_base: String,
    #[serde(skip_serializing)]
    pub api_key: String,
    pub has_api_key: bool,
    pub embed_model: String,
    pub chunk_size: i32,
    pub chunk_overlap: i32,
    pub top_k: i32,
    pub document_count: i32,
    pub chunk_count: i32,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KbDocument {
    pub id: String,
    pub kb_id: String,
    pub name: String,
    pub source_path: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub char_count: i64,
    pub chunk_count: i32,
    pub status: String,
    pub error: Option<String>,
    pub created_at: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // 前端面板 v2 会用，先暴露字段
pub struct KbChunk {
    pub id: String,
    pub kb_id: String,
    pub doc_id: String,
    pub ord: i32,
    pub content: String,
    pub char_start: i32,
    pub char_end: i32,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KbCitation {
    pub doc_id: String,
    pub doc_name: String,
    pub chunk_id: String,
    pub ord: i32,
    pub score: f32,
    pub preview: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct KbAskResult {
    pub question: String,
    pub prompt: String,
    pub citations: Vec<KbCitation>,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IngestDocumentResult {
    pub document: KbDocument,
    pub chunk_count: i32,
}

// ── 行映射 ──────────────────────────────────────────────────────────────

fn row_to_kb(row: &rusqlite::Row) -> rusqlite::Result<KnowledgeBase> {
    let stored_api_key: String = row.get("api_key")?;
    let api_key = crate::db::decrypt_secret(&stored_api_key).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            5,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, error)),
        )
    })?;
    Ok(KnowledgeBase {
        id: row.get("id")?,
        name: row.get("name")?,
        description: row.get("description")?,
        provider: row.get("provider")?,
        api_base: row.get("api_base")?,
        has_api_key: !api_key.is_empty(),
        api_key,
        embed_model: row.get("embed_model")?,
        chunk_size: row.get("chunk_size")?,
        chunk_overlap: row.get("chunk_overlap")?,
        top_k: row.get("top_k")?,
        document_count: row.get::<_, i64>("document_count")? as i32,
        chunk_count: row.get::<_, i64>("chunk_count")? as i32,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn row_to_document(row: &rusqlite::Row) -> rusqlite::Result<KbDocument> {
    Ok(KbDocument {
        id: row.get("id")?,
        kb_id: row.get("kb_id")?,
        name: row.get("name")?,
        source_path: row.get("source_path")?,
        mime_type: row.get("mime_type")?,
        size_bytes: row.get("size_bytes")?,
        char_count: row.get("char_count")?,
        chunk_count: row.get::<_, i64>("chunk_count")? as i32,
        status: row.get("status")?,
        error: row.get("error")?,
        created_at: row.get("created_at")?,
    })
}

async fn fetch_kb(id: String) -> Result<KnowledgeBase, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        fetch_kb_with_conn(&conn, &id)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

fn fetch_kb_with_conn(conn: &Connection, id: &str) -> Result<KnowledgeBase, String> {
    conn.query_row(
        "SELECT k.id, k.name, k.description, k.provider, k.api_base, k.api_key, k.embed_model, \
         k.chunk_size, k.chunk_overlap, k.top_k, \
         COALESCE((SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = k.id), 0) AS document_count, \
         COALESCE((SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = k.id), 0) AS chunk_count, \
         k.created_at, k.updated_at \
         FROM knowledge_bases k WHERE k.id = ?1",
        params![id],
        row_to_kb,
    )
    .map_err(|e| e.to_string())
}

fn fetch_document_with_conn(conn: &Connection, id: &str) -> Result<KbDocument, String> {
    conn.query_row(
        "SELECT id, kb_id, name, source_path, mime_type, size_bytes, char_count, \
         chunk_count, status, error, created_at \
         FROM kb_documents WHERE id = ?1",
        params![id],
        row_to_document,
    )
    .map_err(|e| e.to_string())
}

// ── KB CRUD ─────────────────────────────────────────────────────────────

#[command]
pub async fn list_knowledge_bases() -> Result<Vec<KnowledgeBase>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        let mut stmt = conn
            .prepare(
                "SELECT k.id, k.name, k.description, k.provider, k.api_base, k.api_key, k.embed_model, \
                 k.chunk_size, k.chunk_overlap, k.top_k, \
                 COALESCE((SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = k.id), 0) AS document_count, \
                 COALESCE((SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = k.id), 0) AS chunk_count, \
                 k.created_at, k.updated_at \
                 FROM knowledge_bases k ORDER BY k.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], row_to_kb).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn create_knowledge_base(
    name: String,
    description: Option<String>,
    provider: Option<String>,
    api_base: Option<String>,
    api_key: Option<String>,
    embed_model: Option<String>,
    chunk_size: Option<i32>,
    chunk_overlap: Option<i32>,
    top_k: Option<i32>,
) -> Result<KnowledgeBase, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = format!("kb-{}", Uuid::new_v4());
        let conn = get_connection()?;
        let encrypted_api_key = crate::db::encrypt_secret(&api_key.unwrap_or_default())?;
        conn.execute(
            "INSERT INTO knowledge_bases (id, name, description, provider, api_base, api_key, \
             embed_model, chunk_size, chunk_overlap, top_k) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                id,
                name,
                description.unwrap_or_default(),
                provider.unwrap_or_else(|| "openai".to_string()),
                api_base.unwrap_or_else(|| "https://api.openai.com/v1".to_string()),
                encrypted_api_key,
                embed_model.unwrap_or_else(|| "text-embedding-3-small".to_string()),
                chunk_size.unwrap_or(500),
                chunk_overlap.unwrap_or(50),
                top_k.unwrap_or(5),
            ],
        )
        .map_err(|e| e.to_string())?;
        fetch_kb_with_conn(&conn, &id)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn update_knowledge_base(
    id: String,
    name: Option<String>,
    description: Option<String>,
    provider: Option<String>,
    api_base: Option<String>,
    api_key: Option<String>,
    embed_model: Option<String>,
    chunk_size: Option<i32>,
    chunk_overlap: Option<i32>,
    top_k: Option<i32>,
) -> Result<KnowledgeBase, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let api_key = api_key.as_deref().map(crate::db::encrypt_secret).transpose()?;
        let mut conn = get_connection()?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        let changed = tx.execute(
            "UPDATE knowledge_bases SET
                name = COALESCE(?2, name), description = COALESCE(?3, description),
                provider = COALESCE(?4, provider), api_base = COALESCE(?5, api_base),
                api_key = COALESCE(?6, api_key), embed_model = COALESCE(?7, embed_model),
                chunk_size = COALESCE(?8, chunk_size), chunk_overlap = COALESCE(?9, chunk_overlap),
                top_k = COALESCE(?10, top_k), updated_at = datetime('now')
             WHERE id = ?1",
            params![id, name, description, provider, api_base, api_key, embed_model,
                chunk_size, chunk_overlap, top_k],
        ).map_err(|error| error.to_string())?;
        if changed == 0 {
            return Err(format!("KnowledgeBase not found: {id}"));
        }
        let kb = fetch_kb_with_conn(&tx, &id)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(kb)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn delete_knowledge_base(id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        let n = conn
            .execute("DELETE FROM knowledge_bases WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(n > 0)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

// ── 文档解析 ────────────────────────────────────────────────────────────
// v1 支持：md / txt (native), pdf (pdf-extract), html (scraper), docx (zip + 简易 xml)

fn parse_document(path: &Path) -> Result<(String, String), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime = match ext.as_str() {
        "md" | "markdown" => "text/markdown",
        "txt" => "text/plain",
        "pdf" => "application/pdf",
        "html" | "htm" => "text/html",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        _ => "text/plain",
    };
    let text = match ext.as_str() {
        "md" | "markdown" | "txt" => {
            std::fs::read_to_string(path).map_err(|e| format!("read failed: {e}"))?
        }
        "pdf" => {
            let bytes = std::fs::read(path).map_err(|e| format!("read pdf failed: {e}"))?;
            pdf_extract::extract_text_from_mem(&bytes)
                .map_err(|e| format!("pdf parse failed: {e}"))?
        }
        "html" | "htm" => {
            let raw =
                std::fs::read_to_string(path).map_err(|e| format!("read html failed: {e}"))?;
            let doc = scraper::Html::parse_document(&raw);
            doc.root_element().text().collect::<Vec<_>>().join(" ")
        }
        "docx" => extract_docx_text(path)?,
        _ => std::fs::read_to_string(path).map_err(|e| format!("read failed: {e}"))?,
    };
    Ok((mime.to_string(), text))
}

fn mime_of(path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    match ext.as_str() {
        "md" | "markdown" => "text/markdown".into(),
        "txt" => "text/plain".into(),
        "pdf" => "application/pdf".into(),
        "html" | "htm" => "text/html".into(),
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document".into(),
        _ => "text/plain".into(),
    }
}

fn extract_docx_text(path: &Path) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("open docx: {e}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("docx zip: {e}"))?;
    let mut doc_xml = String::new();
    {
        let mut entry = zip
            .by_name("word/document.xml")
            .map_err(|e| format!("docx missing document.xml: {e}"))?;
        use std::io::Read;
        entry
            .read_to_string(&mut doc_xml)
            .map_err(|e| format!("docx read: {e}"))?;
    }
    // 把 XML 标签剥掉，只留 <w:t> 文本节点的拼接，
    // <w:p> 段落分隔处补一个换行。
    let mut out = String::new();
    let mut in_text = false;
    let mut chars = doc_xml.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '<' {
            let mut tag = String::new();
            while let Some(&nc) = chars.peek() {
                if nc == '>' {
                    chars.next();
                    break;
                }
                tag.push(nc);
                chars.next();
            }
            if tag.starts_with("w:t") {
                in_text = true;
            } else if tag == "/w:t" {
                in_text = false;
            } else if tag.starts_with("/w:p") || tag.starts_with("w:p ") || tag == "w:p" {
                out.push('\n');
            }
        } else if in_text {
            out.push(c);
        }
    }
    Ok(out)
}

// ── 切片 ──────────────────────────────────────────────────────────────────
// 简单策略：先按段落（双换行）切；如果段落超 chunk_size，再按字符窗口切，
// 相邻窗口保留 chunk_overlap 字符。

struct Chunk {
    content: String,
    char_start: usize,
    char_end: usize,
}

fn split_text_into_chunks(text: &str, chunk_size: usize, overlap: usize) -> Vec<Chunk> {
    let mut chunks = Vec::new();
    let normalized = text.replace("\r\n", "\n");
    for paragraph in normalized.split("\n\n") {
        let p = paragraph.trim();
        if p.is_empty() {
            continue;
        }
        if p.chars().count() <= chunk_size {
            chunks.push(Chunk {
                content: p.to_string(),
                char_start: 0,
                char_end: p.chars().count(),
            });
            continue;
        }
        let chars: Vec<char> = p.chars().collect();
        let step = chunk_size.saturating_sub(overlap).max(1);
        let mut i = 0;
        while i < chars.len() {
            let end = (i + chunk_size).min(chars.len());
            let slice: String = chars[i..end].iter().collect();
            chunks.push(Chunk {
                content: slice,
                char_start: i,
                char_end: end,
            });
            if end == chars.len() {
                break;
            }
            i += step;
        }
    }
    chunks
}

// ── 嵌入 API（OpenAI 兼容） ──────────────────────────────────────────────

#[derive(Serialize, Deserialize, Debug)]
struct EmbeddingRequest<'a> {
    input: Vec<&'a str>,
    model: &'a str,
}

#[derive(Deserialize, Debug)]
struct EmbeddingResponse {
    data: Vec<EmbeddingItem>,
}

#[derive(Deserialize, Debug)]
struct EmbeddingItem {
    index: Option<usize>,
    embedding: Vec<f32>,
}

impl EmbeddingResponse {
    fn into_input_order(self, input_count: usize) -> Result<Vec<Vec<f32>>, String> {
        if self.data.len() != input_count {
            return Err(format!(
                "embedding count mismatch: expected {input_count}, received {}",
                self.data.len()
            ));
        }
        if self.data.iter().all(|item| item.index.is_none()) {
            return Ok(self.data.into_iter().map(|item| item.embedding).collect());
        }

        let mut ordered = vec![None; input_count];
        for item in self.data {
            let index = item.index.ok_or("embedding index missing")?;
            let slot = ordered
                .get_mut(index)
                .ok_or_else(|| format!("embedding index out of range: {index}"))?;
            if slot.replace(item.embedding).is_some() {
                return Err(format!("duplicate embedding index: {index}"));
            }
        }
        ordered
            .into_iter()
            .enumerate()
            .map(|(index, slot)| slot.ok_or_else(|| format!("embedding index missing: {index}")))
            .collect()
    }
}

async fn embed_texts(
    api_base: &str,
    api_key: &str,
    model: &str,
    texts: &[String],
) -> Result<Vec<Vec<f32>>, String> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    let url = format!("{}/embeddings", api_base.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("client build: {e}"))?;
    let input_refs: Vec<&str> = texts.iter().map(|s| s.as_str()).collect();
    let body = EmbeddingRequest {
        input: input_refs,
        model,
    };
    let mut req = client.post(&url).json(&body);
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("embedding request failed: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("embedding api {status}: {txt}"));
    }
    let parsed: EmbeddingResponse = resp
        .json()
        .await
        .map_err(|e| format!("embedding parse: {e}"))?;
    parsed.into_input_order(texts.len())
}

fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f64;
    let mut na = 0.0f64;
    let mut nb = 0.0f64;
    for i in 0..a.len() {
        dot += (a[i] as f64) * (b[i] as f64);
        na += (a[i] as f64).powi(2);
        nb += (b[i] as f64).powi(2);
    }
    if na == 0.0 || nb == 0.0 {
        return 0.0;
    }
    (dot / (na.sqrt() * nb.sqrt())) as f32
}

// ── 文档 CRUD ────────────────────────────────────────────────────────────

#[command]
pub async fn list_kb_documents(kb_id: String) -> Result<Vec<KbDocument>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        let mut stmt = conn
            .prepare(
                "SELECT id, kb_id, name, source_path, mime_type, size_bytes, char_count, \
                 chunk_count, status, error, created_at \
                 FROM kb_documents WHERE kb_id = ?1 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![kb_id], row_to_document)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

#[command]
pub async fn delete_kb_document(doc_id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        let n = conn
            .execute("DELETE FROM kb_documents WHERE id = ?1", params![doc_id])
            .map_err(|e| e.to_string())?;
        Ok(n > 0)
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

fn mark_failed_doc(
    kb_id: &str,
    name: &str,
    source_path: &str,
    mime: &str,
    size_bytes: i64,
    err: &str,
) -> Result<(), String> {
    let conn = get_connection()?;
    conn.execute(
        "INSERT INTO kb_documents (id, kb_id, name, source_path, mime_type, size_bytes, status, error) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'failed', ?7)",
        params![
            format!("doc-{}", Uuid::new_v4()),
            kb_id, name, source_path, mime, size_bytes, err
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn fail_ingestion(doc_id: &str, problem: &str) -> Result<(), String> {
    let mut conn = get_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM kb_chunks WHERE doc_id = ?1", params![doc_id])
        .map_err(|error| error.to_string())?;
    tx.execute(
        "UPDATE kb_documents SET status = 'failed', error = ?1, chunk_count = 0 WHERE id = ?2",
        params![problem, doc_id],
    )
    .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())
}

// The renderer can initiate the picker but cannot supply filesystem paths for ingestion.
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DocumentImportOutcome {
    Imported { result: IngestDocumentResult },
    Failed { message: String },
}

#[command]
pub async fn import_kb_documents(
    app: tauri::AppHandle,
    kb_id: String,
) -> Result<Vec<DocumentImportOutcome>, String> {
    let kb = fetch_kb(kb_id).await?;
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("导入知识库文档")
        .add_filter("知识库文档", &["md", "markdown", "txt", "pdf", "html", "htm", "docx"])
        .pick_files(move |selected| {
            let _ = send.send(selected);
        });
    let paths = receive.await.map_err(|error| error.to_string())?.unwrap_or_default();
    let mut results = Vec::with_capacity(paths.len());
    for path in paths {
        let outcome = match path.into_path() {
            Ok(path) => {
                let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned();
                match ingest_document(&kb, path).await {
                    Ok(result) => DocumentImportOutcome::Imported { result },
                    Err(error) => DocumentImportOutcome::Failed { message: format!("{name} · {error}") },
                }
            }
            Err(error) => DocumentImportOutcome::Failed { message: error.to_string() },
        };
        results.push(outcome);
    }
    Ok(results)
}

fn prepare_document(kb: &KnowledgeBase, path: &Path, doc_id: &str) -> Result<Vec<Chunk>, String> {
    let metadata = path.metadata().map_err(|error| format!("Could not read file: {error}"))?;
    if !metadata.is_file() {
        return Err("Selected path is not a file".to_string());
    }
    let source_path = path.to_string_lossy();
    let name = path.file_name().unwrap_or(path.as_os_str()).to_string_lossy();
    let size_bytes = i64::try_from(metadata.len()).map_err(|error| error.to_string())?;

    let (mime, text) = match parse_document(path) {
        Ok((mime, text)) if !text.trim().is_empty() => (mime, text),
        other => {
            let error = other.err().unwrap_or_else(|| "文档解析后为空".to_string());
            mark_failed_doc(&kb.id, &name, &source_path, &mime_of(path), size_bytes, &error)?;
            return Err(error);
        }
    };
    let char_count = text.chars().count() as i64;
    let chunks = split_text_into_chunks(
        &text, kb.chunk_size.max(50) as usize, kb.chunk_overlap.max(0) as usize,
    );
    let conn = get_connection()?;
    conn.execute(
        "INSERT INTO kb_documents (id, kb_id, name, source_path, mime_type, size_bytes, char_count, status)          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ingesting')",
        params![doc_id, kb.id, name, source_path, mime, size_bytes, char_count],
    )
    .map_err(|error| error.to_string())?;
    Ok(chunks)
}

async fn ingest_document(kb: &KnowledgeBase, path: PathBuf) -> Result<IngestDocumentResult, String> {
    let doc_id = format!("doc-{}", Uuid::new_v4());
    let preparation_id = doc_id.clone();
    let settings = kb.clone();
    let chunks = tauri::async_runtime::spawn_blocking(move || prepare_document(&settings, &path, &preparation_id))
        .await.map_err(|error| error.to_string())??;
    let result = write_document_chunks(kb, &doc_id, chunks).await;
    if let Err(problem) = &result {
        let id = doc_id.clone();
        let description = problem.clone();
        tauri::async_runtime::spawn_blocking(move || fail_ingestion(&id, &description))
            .await
            .map_err(|error| error.to_string())
            .and_then(|result| result)
            .map_err(|error| format!("{problem}. Failed to save document status: {error}"))?;
    }
    result
}

async fn write_document_chunks(
    kb: &KnowledgeBase,
    doc_id: &str,
    chunks: Vec<Chunk>,
) -> Result<IngestDocumentResult, String> {
    let chunk_count = i32::try_from(chunks.len()).map_err(|error| error.to_string())?;
    if chunk_count == 0 {
        return Err("切片为空".to_string());
    }
    let mut chunks = chunks.into_iter();
    let mut ordinal = 0i32;
    loop {
        let batch: Vec<_> = chunks.by_ref().take(32).collect();
        if batch.is_empty() {
            break;
        }
        let texts: Vec<String> = batch.iter().map(|chunk| chunk.content.clone()).collect();
        let vectors = embed_texts(&kb.api_base, &kb.api_key, &kb.embed_model, &texts)
            .await.map_err(|error| format!("embedding failed: {error}"))?;
        let kb_id = kb.id.clone();
        let doc_id = doc_id.to_string();
        let size = batch.len() as i32;
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let mut conn = get_connection()?;
            let tx = conn.transaction().map_err(|error| error.to_string())?;
            for (index, (chunk, vector)) in batch.into_iter().zip(vectors).enumerate() {
                let id = format!("chk-{}", Uuid::new_v4());
                let embedding = serde_json::to_string(&vector).map_err(|error| error.to_string())?;
                tx.execute(
                    "INSERT INTO kb_chunks (id, kb_id, doc_id, ord, content, embedding, char_start, char_end)                      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![id, kb_id, doc_id, ordinal + index as i32, chunk.content, embedding, chunk.char_start as i64, chunk.char_end as i64],
                )
                .map_err(|error| error.to_string())?;
            }
            tx.commit().map_err(|error| error.to_string())
        }).await.map_err(|error| error.to_string())??;
        ordinal += size;
    }

    let kb_id = kb.id.clone();
    let doc_id = doc_id.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = get_connection()?;
        let tx = conn.transaction().map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE kb_documents SET status = 'ready', chunk_count = ?1 WHERE id = ?2",
            params![chunk_count, doc_id],
        )
        .map_err(|error| error.to_string())?;
        tx.execute(
            "UPDATE knowledge_bases SET updated_at = datetime('now') WHERE id = ?1",
            params![kb_id],
        )
        .map_err(|error| error.to_string())?;
        let document = fetch_document_with_conn(&tx, &doc_id)?;
        tx.commit().map_err(|error| error.to_string())?;
        Ok(IngestDocumentResult { document, chunk_count })
    })
    .await.map_err(|error| error.to_string())?
}

// ── 检索 ──────────────────────────────────────────────────────────────────
// 把 KB 下所有 chunks 加载到内存 + 向量化 query → cosine 排序 → top_k。
// v1 没有引入 sqlite-vec / hnsw；规模大了换 sqlite-vec 即可，函数签名不变。

#[command]
pub async fn kb_search(
    kb_id: String,
    query: String,
    top_k: Option<i32>,
) -> Result<Vec<KbCitation>, String> {
    let kb = fetch_kb(kb_id.clone()).await?;
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let k = top_k.unwrap_or(kb.top_k).max(1) as usize;
    let query_vec = embed_texts(
        &kb.api_base,
        &kb.api_key,
        &kb.embed_model,
        &[trimmed.to_string()],
    )
        .await?
        .into_iter()
        .next()
        .ok_or_else(|| "embedding returned empty".to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        let conn = get_connection()?;
        let mut stmt = conn
            .prepare(
                "SELECT c.id, c.doc_id, c.content, c.ord, c.embedding, d.name \
                 FROM kb_chunks c JOIN kb_documents d ON d.id = c.doc_id \
                 WHERE c.kb_id = ?1 AND d.status = 'ready'",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![kb_id], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get::<_, i64>(3)? as i32,
                    r.get(4)?,
                    r.get(5)?,
                ))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<(String, String, String, i32, String, String)>, _>>()
            .map_err(|error| error.to_string())?;

        let mut scored: Vec<(f32, KbCitation)> = Vec::with_capacity(rows.len());
        for (chunk_id, doc_id, content, ord, embedding, doc_name) in rows {
            let vec: Vec<f32> = serde_json::from_str(&embedding)
                .map_err(|error| format!("Invalid embedding for {chunk_id}: {error}"))?;
            let score = cosine_similarity(&query_vec, &vec);
            let preview: String = content.chars().take(160).collect();
            scored.push((
                score,
                KbCitation {
                    doc_id,
                    doc_name,
                    chunk_id,
                    ord,
                    score,
                    preview,
                },
            ));
        }
        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        Ok(scored.into_iter().take(k).map(|(_, c)| c).collect())
    })
    .await
    .map_err(|error| format!("join error: {error}"))?
}

// ── 问答 ──────────────────────────────────────────────────────────────────
// kb_ask：检索 top-K + 构造 RAG prompt + 返回。
// 真正的 LLM 调用由前端已有的 chat composer 完成（避免后端再绑一套 LLM），
// 但后端先把 prompt + 引用准备好，前端一键「发到聊天」。

#[command]
pub async fn kb_ask(
    kb_id: String,
    question: String,
    top_k: Option<i32>,
) -> Result<KbAskResult, String> {
    let citations = kb_search(kb_id.clone(), question.clone(), top_k).await?;
    let mut context = String::new();
    for (i, c) in citations.iter().enumerate() {
        context.push_str(&format!(
            "[{}] {} (chunk #{})\n{}\n\n",
            i + 1,
            c.doc_name,
            c.ord,
            c.preview
        ));
    }
    let prompt = format!(
        "你是一个基于本地知识库的助手。请只根据下面提供的资料回答问题；资料不足时请直接说明「资料中没有提到」。\n\
         回答时在句末用 [n] 标注引用的资料编号。\n\n\
         ## 检索到的资料\n{context}\n\
         ## 问题\n{question}\n\n\
         ## 回答\n"
    );
    Ok(KbAskResult {
        question,
        prompt,
        citations,
    })
}

// ── 单元测试 ──────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn knowledge_base_import_search_and_recovery() {
        use axum::{http::StatusCode, routing::post, Json, Router};
        use serde_json::{json, Value};

        let dir = tempfile::tempdir().unwrap();
        crate::db::init_test_database(dir.path()).unwrap();
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/embeddings",
            post(|Json(body): Json<Value>| async move {
                let inputs = body["input"].as_array().unwrap();
                let mut data = Vec::new();
                for (index, input) in inputs.iter().enumerate().rev() {
                    let input = input.as_str().unwrap();
                    if input.contains("Unavailable") {
                        return Err(StatusCode::SERVICE_UNAVAILABLE);
                    }
                    let embedding = if input.contains("Orchid") {
                        [1, 0]
                    } else {
                        [0, 1]
                    };
                    data.push(json!({ "index": index, "embedding": embedding }));
                }
                Ok(Json(json!({ "data": data })))
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let kb = create_knowledge_base(
            "Local test".into(),
            None,
            None,
            Some(format!("http://{address}")),
            None,
            Some("test-embedding".into()),
            Some(50),
            Some(0),
            Some(1),
        )
        .await
        .unwrap();
        let path = dir.path().join("reference.txt");
        std::fs::write(&path, "Unavailable").unwrap();
        let error = ingest_document(&kb, path.clone()).await.unwrap_err();
        assert!(error.contains("503"), "{error}");
        let docs = list_kb_documents(kb.id.clone()).await.unwrap();
        assert_eq!(docs.len(), 1);
        assert_eq!(docs[0].status, "failed");
        assert!(kb_search(kb.id.clone(), "Orchid".into(), None)
            .await
            .unwrap()
            .is_empty());

        let reference = format!("{}\n\nOrchid care guide", "Granite ".repeat(7));
        std::fs::write(&path, reference).unwrap();
        let imported = ingest_document(&kb, path).await.unwrap();
        assert_eq!(imported.document.status, "ready");
        assert!(imported.chunk_count > 1);
        let citations = kb_search(kb.id.clone(), "Orchid".into(), None).await.unwrap();
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].doc_id, imported.document.id);
        assert!(citations[0].preview.contains("Orchid care guide"));
        assert_eq!(citations[0].score, 1.0);
        assert!(delete_kb_document(imported.document.id).await.unwrap());
        assert!(kb_search(kb.id, "Orchid".into(), None).await.unwrap().is_empty());
        server.abort();
    }

    #[test]
    fn embedding_response_preserves_input_alignment() {
        for data in [
            r#"[{"index":1,"embedding":[2.0]},{"index":0,"embedding":[1.0]}]"#,
            r#"[{"embedding":[1.0]},{"embedding":[2.0]}]"#,
        ] {
            let response: EmbeddingResponse =
                serde_json::from_str(&format!(r#"{{"data":{data}}}"#)).unwrap();
            assert_eq!(
                response.into_input_order(2).unwrap(),
                vec![vec![1.0], vec![2.0]]
            );
        }
    }

    #[test]
    fn embedding_response_rejects_ambiguous_alignment() {
        for data in [
            r#"[{"index":0,"embedding":[1.0]}]"#,
            r#"[{"index":0,"embedding":[1.0]},{"index":0,"embedding":[2.0]}]"#,
            r#"[{"index":0,"embedding":[1.0]},{"index":2,"embedding":[2.0]}]"#,
            r#"[{"index":0,"embedding":[1.0]},{"embedding":[2.0]}]"#,
        ] {
            let response: EmbeddingResponse =
                serde_json::from_str(&format!(r#"{{"data":{data}}}"#)).unwrap();
            assert!(response.into_input_order(2).is_err(), "{data}");
        }
    }

    #[test]
    fn fallback_document_reader_reports_invalid_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.unknown");
        std::fs::write(&path, [0xff]).unwrap();
        let error = parse_document(&path).unwrap_err();
        assert!(error.starts_with("read failed:"), "{error}");
    }

    #[test]
    fn fetch_after_write_reuses_existing_connection() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE knowledge_bases (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                provider TEXT NOT NULL DEFAULT 'openai', api_base TEXT NOT NULL,
                api_key TEXT NOT NULL DEFAULT '', embed_model TEXT NOT NULL,
                chunk_size INTEGER NOT NULL, chunk_overlap INTEGER NOT NULL, top_k INTEGER NOT NULL,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE kb_documents (id TEXT PRIMARY KEY, kb_id TEXT NOT NULL);
            CREATE TABLE kb_chunks (id TEXT PRIMARY KEY, kb_id TEXT NOT NULL);
            INSERT INTO knowledge_bases VALUES (
                'kb-1', 'Docs', '', 'openai', 'https://api.openai.com/v1', '',
                'text-embedding-3-small', 500, 50, 5, 'now', 'now'
            );",
        )
        .unwrap();

        let knowledge_base = fetch_kb_with_conn(&conn, "kb-1").unwrap();
        assert_eq!(knowledge_base.name, "Docs");
        assert!(!knowledge_base.has_api_key);
    }

    #[test]
    fn serialized_knowledge_base_never_exposes_api_key() {
        let knowledge_base = KnowledgeBase {
            id: "kb-1".to_string(),
            name: "Docs".to_string(),
            description: String::new(),
            provider: "openai".to_string(),
            api_base: "https://api.openai.com/v1".to_string(),
            api_key: "secret-value".to_string(),
            has_api_key: true,
            embed_model: "text-embedding-3-small".to_string(),
            chunk_size: 500,
            chunk_overlap: 50,
            top_k: 5,
            document_count: 0,
            chunk_count: 0,
            created_at: "now".to_string(),
            updated_at: "now".to_string(),
        };

        let serialized = serde_json::to_value(knowledge_base).unwrap();
        assert!(serialized.get("apiKey").is_none());
        assert_eq!(
            serialized
                .get("hasApiKey")
                .and_then(|value| value.as_bool()),
            Some(true)
        );
    }

    #[test]
    fn chunker_short_paragraph_yields_one_chunk() {
        let chunks = split_text_into_chunks("hello world", 500, 50);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].content, "hello world");
        assert_eq!(chunks[0].char_start, 0);
        assert_eq!(chunks[0].char_end, 11);
    }

    #[test]
    fn chunker_splits_long_paragraph_with_overlap() {
        // 100 字符的段落，chunk_size=30, overlap=10 → step=20
        // 期望：30, 30, 30, 30, 20 = 5 个 chunk（最后一个是残余段）
        let text: String = "a".repeat(100);
        let chunks = split_text_into_chunks(&text, 30, 10);
        assert_eq!(chunks.len(), 5);
        assert_eq!(chunks[0].char_start, 0);
        assert_eq!(chunks[0].char_end, 30);
        assert_eq!(chunks[1].char_start, 20);
        assert_eq!(chunks[1].char_end, 50);
        assert_eq!(chunks[4].char_end, 100);
        assert_eq!(chunks[4].char_start, 80);
    }

    #[test]
    fn chunker_splits_by_paragraph_first() {
        let text = "第一段比较短。\n\n第二段也是。\n\n第三段也短。";
        let chunks = split_text_into_chunks(text, 500, 50);
        assert_eq!(chunks.len(), 3);
    }

    #[test]
    fn chunker_skips_empty_paragraphs() {
        let text = "\n\n\n\n   \n\n正文。\n\n\n\n";
        let chunks = split_text_into_chunks(text, 500, 50);
        assert_eq!(chunks.len(), 1);
        assert_eq!(chunks[0].content, "正文。");
    }

    #[test]
    fn cosine_identical_vectors_yields_one() {
        let v = vec![1.0, 2.0, 3.0];
        assert!((cosine_similarity(&v, &v) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn cosine_orthogonal_yields_zero() {
        let a = vec![1.0, 0.0];
        let b = vec![0.0, 1.0];
        assert!(cosine_similarity(&a, &b).abs() < 1e-6);
    }

    #[test]
    fn cosine_mismatched_lengths_yields_zero() {
        let a = vec![1.0, 2.0];
        let b = vec![1.0, 2.0, 3.0];
        assert_eq!(cosine_similarity(&a, &b), 0.0);
    }

    #[test]
    fn cosine_empty_yields_zero() {
        let a: Vec<f32> = vec![];
        let b: Vec<f32> = vec![];
        assert_eq!(cosine_similarity(&a, &b), 0.0);
    }

    #[test]
    fn mime_of_handles_known_extensions() {
        assert_eq!(mime_of(Path::new("/x/a.md")), "text/markdown");
        assert_eq!(mime_of(Path::new("/x/a.txt")), "text/plain");
        assert_eq!(mime_of(Path::new("/x/a.pdf")), "application/pdf");
        assert_eq!(
            mime_of(Path::new("/x/a.docx")),
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        );
        assert_eq!(mime_of(Path::new("/x/a")), "text/plain");
    }
}
