use std::path::Path;

use fastmd_contracts::wire::{validate_wire_value, BridgeMessage, BridgeMessageKind, OpenVia};
use serde_json::{json, Value};

use crate::document::{HostDocumentRegistry, OpenedSession};
use crate::storage::{HostAppDataStore, HostRecentLedgerStore};

#[derive(Debug)]
pub struct HostBridgeBackend {
    pub documents: HostDocumentRegistry,
    pub app_data: HostAppDataStore,
    pub recent_ledger: HostRecentLedgerStore,
}

impl HostBridgeBackend {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            documents: HostDocumentRegistry::new(),
            app_data: HostAppDataStore::new(data_dir),
            recent_ledger: HostRecentLedgerStore::new(data_dir),
        }
    }

    pub fn open_document(&mut self, path: &Path, via: OpenVia) -> Result<OpenedSession, String> {
        let session = self.documents.open_local_markdown(path, via)?;
        self.recent_ledger.record_open(
            session.document_id.clone(),
            session.display_name.clone(),
            session.redacted_path.clone(),
            session.opened_at.clone(),
            session.canonical_path.clone(),
        )?;
        Ok(session)
    }

    pub fn dispatch_message(&mut self, raw_message: &Value) -> Result<Value, String> {
        validate_wire_value("bridgeMessage", raw_message).map_err(|e| e.join("; "))?;
        let msg: BridgeMessage =
            serde_json::from_value(raw_message.clone()).map_err(|e| e.to_string())?;
        if msg.kind != BridgeMessageKind::Request {
            return Err("only request messages can be dispatched to host bridge".to_string());
        }
        let payload_val = Value::Object(msg.payload);
        let result = match msg.msg_type.as_str() {
            "loadDocument" => {
                let doc_id = payload_val
                    .get("documentId")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "missing documentId".to_string())?;
                self.documents
                    .load_document(doc_id)
                    .map_err(|m| ("E_DOC_LOAD", m))
            }
            "saveDocument" => self
                .documents
                .save_document(&payload_val)
                .and_then(|res| serde_json::to_value(res).map_err(|e| e.to_string()))
                .map_err(|m| ("E_DOC_SAVE", m)),
            "appData" => self
                .app_data
                .handle_request(&payload_val)
                .map_err(|m| ("E_APPDATA", m)),
            "recentLedger" => self
                .recent_ledger
                .snapshot()
                .and_then(|l| serde_json::to_value(l).map_err(|e| e.to_string()))
                .map_err(|m| ("E_LEDGER", m)),
            other => Err(("E_BRIDGE_NO_HANDLER", format!("unknown bridge request: {other}"))),
        };

        let response_payload = match result {
            Ok(ok) => ok,
            Err((code, message)) => json!({
                "__bridgeError": {
                    "code": code,
                    "message": message,
                }
            }),
        };

        let reply = json!({
            "v": 1,
            "id": msg.id,
            "kind": "response",
            "type": msg.msg_type,
            "payload": response_payload,
        });
        validate_wire_value("bridgeMessage", &reply).map_err(|e| e.join("; "))?;
        Ok(reply)
    }
}

pub fn build_document_opened_bridge_event(seq_id: &str, session: &OpenedSession) -> Result<Value, String> {
    let payload = serde_json::to_value(&session.opened_event).map_err(|e| e.to_string())?;
    let event = json!({
        "v": 1,
        "id": seq_id,
        "kind": "event",
        "type": "documentOpened",
        "payload": payload,
    });
    validate_wire_value("bridgeMessage", &event).map_err(|e| e.join("; "))?;
    Ok(event)
}
