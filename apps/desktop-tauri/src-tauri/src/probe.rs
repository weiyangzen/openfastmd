#[cfg(test)]
mod tests {
    use std::fs;

    use fastmd_contracts::wire::{validate_wire_value, DocumentEdit, Fingerprint, OpenVia};
    use fastmd_core::document_policy::apply_save_with_fingerprint;
    use serde::Deserialize;
    use serde_json::{json, Value};

    use crate::bridge::HostBridgeBackend;

    #[derive(Deserialize)]
    struct WireCaseInput {
        name: String,
        kind: String,
        value: Value,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct SaveCaseInput {
        name: String,
        text: String,
        edit: DocumentEdit,
        expected_fingerprint: Fingerprint,
        disk_fingerprint: Fingerprint,
    }

    #[derive(Deserialize)]
    struct ProbeInput {
        op: String,
        #[serde(default)]
        cases: Vec<Value>,
    }

    #[test]
    fn fastmd_probe() {
        let Ok(in_path) = std::env::var("FASTMD_PROBE_IN") else {
            return;
        };
        let out_path = std::env::var("FASTMD_PROBE_OUT").expect("FASTMD_PROBE_OUT must be set");
        let raw = fs::read_to_string(&in_path).expect("read FASTMD_PROBE_IN");
        let input: ProbeInput = serde_json::from_str(&raw).expect("parse probe input");
        let payload = match input.op.as_str() {
            "wire" => {
                let results: Vec<Value> = input
                    .cases
                    .into_iter()
                    .map(|item| {
                        let case: WireCaseInput =
                            serde_json::from_value(item).expect("valid wire case");
                        let valid = validate_wire_value(&case.kind, &case.value).is_ok();
                        json!({ "name": case.name, "valid": valid })
                    })
                    .collect();
                json!({ "cases": results })
            }
            "save" => {
                let results: Vec<Value> = input
                    .cases
                    .into_iter()
                    .map(|item| {
                        let case: SaveCaseInput =
                            serde_json::from_value(item).expect("valid save case");
                        let outcome = apply_save_with_fingerprint(
                            &case.text,
                            &case.expected_fingerprint,
                            &case.disk_fingerprint,
                            &case.edit,
                        );
                        json!({
                            "name": case.name,
                            "status": outcome.status,
                            "text": outcome.text,
                        })
                    })
                    .collect();
                json!({ "cases": results })
            }
            other => panic!("unsupported probe op: {other}"),
        };
        fs::write(&out_path, serde_json::to_vec(&payload).expect("json"))
            .expect("write FASTMD_PROBE_OUT");
    }

    #[test]
    fn bridge_roundtrips_document_load_save_appdata_and_ledger() {
        let dir = std::env::temp_dir().join(format!("fastmd-tauri-bridge-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let md = dir.join("diagram.md");
        fs::write(&md, "# Title\n```mermaid\ngraph TD\nA-->B\n```\n").expect("write md");

        let mut backend = HostBridgeBackend::new(&dir);
        let session = backend
            .open_document(&md, OpenVia::ExplicitPath)
            .expect("open document");

        let load_reply = backend
            .dispatch_message(&json!({
                "v": 1,
                "id": "m1",
                "kind": "request",
                "type": "loadDocument",
                "payload": { "documentId": session.document_id }
            }))
            .expect("loadDocument reply");
        assert_eq!(load_reply["payload"]["text"], session.text);

        let save_reply = backend
            .dispatch_message(&json!({
                "v": 1,
                "id": "m2",
                "kind": "request",
                "type": "saveDocument",
                "payload": {
                    "documentId": session.document_id,
                    "expectedFingerprint": session.fingerprint,
                    "edit": { "startLine": 4, "endLine": 5, "lines": ["A-->C"] }
                }
            }))
            .expect("saveDocument reply");
        assert_eq!(save_reply["payload"]["status"], "saved");

        let put_reply = backend
            .dispatch_message(&json!({
                "v": 1,
                "id": "m3",
                "kind": "request",
                "type": "appData",
                "payload": { "op": "put", "key": "pref.v1", "value": "white" }
            }))
            .expect("appData put reply");
        assert!(put_reply["payload"]["keys"].as_array().is_some());

        let get_reply = backend
            .dispatch_message(&json!({
                "v": 1,
                "id": "m4",
                "kind": "request",
                "type": "appData",
                "payload": { "op": "get", "key": "pref.v1" }
            }))
            .expect("appData get reply");
        assert_eq!(get_reply["payload"]["value"], "white");

        let ledger_reply = backend
            .dispatch_message(&json!({
                "v": 1,
                "id": "m5",
                "kind": "request",
                "type": "recentLedger",
                "payload": {}
            }))
            .expect("recentLedger reply");
        let entries = ledger_reply["payload"]["entries"].as_array().expect("entries");
        assert_eq!(entries.len(), 1);
        assert!(!entries[0]["redactedPath"]
            .as_str()
            .expect("redactedPath")
            .starts_with('/'));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn shell_state_opens_recent_and_applies_diagram_patch_within_fence() {
        let dir = std::env::temp_dir().join(format!("fastmd-tauri-shell-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let md = dir.join("flow.md");
        fs::write(&md, "# Flow\n```mermaid\ngraph TD\nA-->B\n```\n").expect("write md");

        let state = crate::shell::DesktopShellState::new(&dir);
        let boot = state
            .open_document(&md, OpenVia::ExplicitPath)
            .expect("open document");
        let doc_id = boot.shell_state.document_id.expect("doc id");
        let fp = boot.shell_state.fingerprint.expect("fp");
        let opened = state.last_opened_event().expect("opened event");
        assert_eq!(opened.document_id, doc_id);

        let outside = state
            .apply_diagram_patch(
                &doc_id,
                fp,
                &json!({ "fenceIndex": 0, "source": { "startLine": 1, "endLine": 2, "lines": ["bad"] } }),
            )
            .expect("returns rejected status");
        assert_eq!(outside.status, fastmd_contracts::wire::SaveStatus::Rejected);

        let inside = state
            .apply_diagram_patch(
                &doc_id,
                fp,
                &json!({ "fenceIndex": 0, "source": { "startLine": 4, "endLine": 5, "lines": ["A-->Z"] } }),
            )
            .expect("returns saved status");
        assert_eq!(inside.status, fastmd_contracts::wire::SaveStatus::Saved);

        let reopened = state.open_recent_entry(&doc_id).expect("reopen recent");
        assert!(reopened.shell_state.markdown.contains("A-->Z"));
        let _ = fs::remove_dir_all(&dir);
    }
}
