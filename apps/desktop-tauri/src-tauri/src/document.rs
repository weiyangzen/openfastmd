use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use fastmd_contracts::wire::{
    validate_wire_value, DocumentOpened, Fingerprint, OpenVia, SaveRequest, SaveResult, SaveStatus,
    SourcePatch,
};
use fastmd_core::document_policy::{
    apply_source_patch_text, canonicalize_same_dir_markdown, fingerprints_match,
    load_markdown_document, redact_path_for_wire, save_markdown_file_atomic,
    save_markdown_file_with_edit,
};
use serde_json::{json, Value};

use crate::identity::current_iso_utc;

#[derive(Debug, Clone)]
pub struct OpenedSession {
    pub document_id: String,
    pub display_name: String,
    pub canonical_path: PathBuf,
    pub redacted_path: String,
    pub opened_at: String,
    pub text: String,
    pub fingerprint: Fingerprint,
    pub opened_event: DocumentOpened,
}

#[derive(Debug, Default)]
pub struct HostDocumentRegistry {
    next_seq: u64,
    id_to_path: BTreeMap<String, PathBuf>,
    path_to_id: BTreeMap<PathBuf, String>,
}

impl HostDocumentRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn open_local_markdown(
        &mut self,
        path: &Path,
        via: OpenVia,
    ) -> Result<OpenedSession, String> {
        let canonical = canonicalize_same_dir_markdown(path).map_err(|e| e.to_string())?;
        let (loaded, fingerprint) =
            load_markdown_document(&canonical).map_err(|e| e.to_string())?;
        let document_id = if let Some(existing) = self.path_to_id.get(&canonical) {
            existing.clone()
        } else {
            self.next_seq += 1;
            let id = format!("doc-{}", self.next_seq);
            self.path_to_id.insert(canonical.clone(), id.clone());
            self.id_to_path.insert(id.clone(), canonical.clone());
            id
        };
        let redacted_path = redact_path_for_wire(&canonical);
        let opened_at = current_iso_utc();
        let opened_event = DocumentOpened {
            document_id: document_id.clone(),
            display_name: loaded.document.display_name.clone(),
            redacted_path: redacted_path.clone(),
            opened_at: opened_at.clone(),
            via,
        };
        let wire_val = serde_json::to_value(&opened_event).map_err(|e| e.to_string())?;
        validate_wire_value("documentOpened", &wire_val).map_err(|e| e.join("; "))?;

        Ok(OpenedSession {
            document_id,
            display_name: loaded.document.display_name,
            canonical_path: canonical,
            redacted_path,
            opened_at,
            text: loaded.markdown,
            fingerprint,
            opened_event,
        })
    }

    pub fn load_document(&self, document_id: &str) -> Result<Value, String> {
        let path = self
            .id_to_path
            .get(document_id)
            .ok_or_else(|| format!("unknown documentId: {document_id}"))?;
        let (loaded, fingerprint) = load_markdown_document(path).map_err(|e| e.to_string())?;
        Ok(json!({
            "documentId": document_id,
            "text": loaded.markdown,
            "fingerprint": fingerprint,
        }))
    }

    pub fn save_document(&self, raw_request: &Value) -> Result<SaveResult, String> {
        validate_wire_value("saveRequest", raw_request).map_err(|e| e.join("; "))?;
        let req: SaveRequest =
            serde_json::from_value(raw_request.clone()).map_err(|e| e.to_string())?;
        let Some(path) = self.id_to_path.get(&req.document_id) else {
            return Ok(SaveResult {
                document_id: req.document_id,
                status: SaveStatus::Rejected,
                fingerprint: None,
                message: Some("unknown documentId".to_string()),
            });
        };
        let outcome =
            match save_markdown_file_with_edit(path, &req.expected_fingerprint, &req.edit) {
                Ok(out) => out,
                Err(err) => {
                    return Ok(SaveResult {
                        document_id: req.document_id,
                        status: SaveStatus::Rejected,
                        fingerprint: None,
                        message: Some(err.to_string()),
                    });
                }
            };
        let res = SaveResult {
            document_id: req.document_id,
            status: outcome.status,
            fingerprint: outcome.fingerprint,
            message: outcome.message,
        };
        let encoded = serde_json::to_value(&res).map_err(|e| e.to_string())?;
        validate_wire_value("saveResult", &encoded).map_err(|e| e.join("; "))?;
        Ok(res)
    }

    /// Applies both `source` and `mallard` diagram patches and atomically flushes
    /// edited Markdown bytes (temp file + sync + rename). Never claims `Saved` without
    /// verifying fingerprint match and writing edited bytes to disk.
    pub fn apply_diagram_patch(
        &self,
        document_id: &str,
        expected_fingerprint: Fingerprint,
        raw_patch: &Value,
    ) -> Result<SaveResult, String> {
        validate_wire_value("sourcePatch", raw_patch).map_err(|e| e.join("; "))?;
        let patch: SourcePatch =
            serde_json::from_value(raw_patch.clone()).map_err(|e| e.to_string())?;
        let Some(path) = self.id_to_path.get(document_id) else {
            return Ok(SaveResult {
                document_id: document_id.to_string(),
                status: SaveStatus::Rejected,
                fingerprint: None,
                message: Some("unknown documentId".to_string()),
            });
        };
        let (loaded, current_fp) = load_markdown_document(path).map_err(|e| e.to_string())?;
        if !fingerprints_match(&expected_fingerprint, &current_fp) {
            return Ok(SaveResult {
                document_id: document_id.to_string(),
                status: SaveStatus::Conflict,
                fingerprint: Some(current_fp),
                message: Some("document changed on disk".to_string()),
            });
        }
        let next_markdown = match apply_source_patch_text(&loaded.markdown, &patch) {
            Ok(updated) => updated,
            Err(err) => {
                return Ok(SaveResult {
                    document_id: document_id.to_string(),
                    status: SaveStatus::Rejected,
                    fingerprint: None,
                    message: Some(err.to_string()),
                });
            }
        };
        let outcome = save_markdown_file_atomic(path, &expected_fingerprint, &next_markdown)
            .map_err(|e| e.to_string())?;
        let res = SaveResult {
            document_id: document_id.to_string(),
            status: outcome.status,
            fingerprint: outcome.fingerprint,
            message: outcome.message,
        };
        let encoded = serde_json::to_value(&res).map_err(|e| e.to_string())?;
        validate_wire_value("saveResult", &encoded).map_err(|e| e.join("; "))?;
        Ok(res)
    }
}
