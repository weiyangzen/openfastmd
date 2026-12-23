#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use fastmd_contracts::shell_v2::{
        LaunchKind, SaveCopyOutcome, ShellCloseReason, ShellErrorCode, ShellReply,
    };
    use fastmd_contracts::wire::{
        validate_wire_value, DocumentEdit, Fingerprint, OpenVia, SaveStatus,
    };
    use fastmd_core::document_policy::apply_save_with_fingerprint;
    use serde::Deserialize;
    use serde_json::{json, Value};

    use crate::bridge::HostBridgeBackend;
    use crate::registry::{generate_uuid_v4, TriggerToggleOutcome, WindowRegistry};
    use crate::save_dialog::SaveDialogChoice;

    static TEST_SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_workspace(tag: &str) -> (PathBuf, PathBuf, PathBuf, PathBuf, PathBuf, PathBuf) {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!(
            "fastmd-tauri-{tag}-{}-{seq}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("work");
        let sub = root.join("sub");
        let data_dir = base.join("appdata");
        fs::create_dir_all(&sub).expect("create sub");
        fs::create_dir_all(&data_dir).expect("create appdata");
        let doc_a = root.join("a.md");
        let doc_b = sub.join("b.md");
        let outside = base.join("outside.md");
        fs::write(&doc_a, "# Doc A\n\n[B](sub/b.md)\n").expect("write a");
        fs::write(&doc_b, "# Doc B\n\n[A](../a.md)\n").expect("write b");
        fs::write(&outside, "# Outside\n").expect("write outside");
        (base, root, data_dir, doc_a, doc_b, outside)
    }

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
    fn tauri_config_defaults_always_on_top_false_and_acl_admits_peer_windows() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).expect("conf");
        assert_eq!(conf["app"]["windows"][0]["alwaysOnTop"], json!(false));

        let cap: Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).expect("cap");
        let windows = cap["windows"].as_array().expect("windows array");
        assert!(windows.contains(&json!("preview")));
        assert!(windows.contains(&json!("preview-*")));
    }

    #[test]
    fn bridge_roundtrips_document_load_save_appdata_and_ledger() {
        let (base, root, _data, _a, _b, _out) = temp_workspace("bridge");
        let md = root.join("diagram.md");
        fs::write(&md, "# Title\n```mermaid\ngraph TD\nA-->B\n```\n").expect("write md");

        let mut backend = HostBridgeBackend::new(&root);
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
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn registry_atomically_flushes_source_and_mallard_diagram_patches() {
        let (base, root, data_dir, _a, _b, _out) = temp_workspace("atomic-patch");
        let md = root.join("flow.md");
        fs::write(&md, "# Flow\n```mermaid\ngraph TD\nA-->B\n```\n").expect("write md");

        let reg = WindowRegistry::new(&data_dir);
        let plan = reg
            .open_root(Some("preview"), &md, OpenVia::ExplicitPath, LaunchKind::Explicit)
            .expect("open document");
        let doc_id = plan.bootstrap.shell_state.document_id.clone().expect("doc id");
        let fp = plan.bootstrap.shell_state.fingerprint.expect("fp");
        let opened = reg.last_opened_event("preview").expect("opened event");
        assert_eq!(opened.document_id, doc_id);

        let outside = reg
            .apply_diagram_patch(
                "preview",
                &doc_id,
                fp,
                &json!({ "fenceIndex": 0, "source": { "startLine": 1, "endLine": 2, "lines": ["bad"] } }),
            )
            .expect("returns rejected status");
        assert_eq!(outside.status, SaveStatus::Rejected);

        let inside = reg
            .apply_diagram_patch(
                "preview",
                &doc_id,
                fp,
                &json!({ "fenceIndex": 0, "source": { "startLine": 4, "endLine": 5, "lines": ["A-->Z"] } }),
            )
            .expect("returns saved status");
        assert_eq!(inside.status, SaveStatus::Saved);
        assert!(fs::read_to_string(&md).unwrap().contains("A-->Z"));

        // Mallard-only metadata patch MUST flush edited YAML header bytes to disk atomically!
        let fp2 = inside.fingerprint.expect("fp2");
        let meta_only = reg
            .apply_diagram_patch(
                "preview",
                &doc_id,
                fp2,
                &json!({ "fenceIndex": 0, "mallard": { "layout": "compact" } }),
            )
            .expect("mallard patch saved");
        assert_eq!(meta_only.status, SaveStatus::Saved);
        let disk_after_meta = fs::read_to_string(&md).unwrap();
        assert!(disk_after_meta.contains("mallard:"));
        assert!(disk_after_meta.contains("layout: compact"));
        assert!(disk_after_meta.contains("A-->Z"));

        // Stale fingerprint MUST report Conflict and never claim Saved!
        let conflict = reg
            .apply_diagram_patch(
                "preview",
                &doc_id,
                fp,
                &json!({ "fenceIndex": 0, "mallard": { "layout": "stale" } }),
            )
            .expect("conflict check");
        assert_eq!(conflict.status, SaveStatus::Conflict);
        assert!(!fs::read_to_string(&md).unwrap().contains("layout: stale"));

        let reopened = reg.open_recent_entry(&doc_id).expect("reopen recent");
        assert!(reopened.bootstrap.shell_state.markdown.contains("A-->Z"));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn all_four_pin_combinations_and_compositor_refusal_behave_independently() {
        for (a_pin, b_pin) in [(false, false), (false, true), (true, false), (true, true)] {
            let (base, _root, data_dir, doc_a, _doc_b, _out) = temp_workspace("pins");
            let reg = WindowRegistry::new(&data_dir);

            let plan_a = reg
                .open_root(None, &doc_a, OpenVia::Space, LaunchKind::Manager)
                .expect("open A");
            assert!(!plan_a.bootstrap.shell_state.pinned);

            if a_pin {
                let r = reg.set_pinned(
                    &plan_a.label,
                    &json!({
                        "v": 2,
                        "id": generate_uuid_v4(),
                        "sessionId": plan_a.bootstrap.session_id,
                        "revision": plan_a.bootstrap.revision,
                        "pinned": true
                    }),
                    |desired, _| Ok(desired),
                );
                assert!(r.is_ok());
            }

            let mut spawned_b = String::new();
            let nested = reg.open_nested_markdown(
                &plan_a.label,
                &json!({
                    "v": 2,
                    "id": generate_uuid_v4(),
                    "sessionId": plan_a.bootstrap.session_id,
                    "revision": plan_a.bootstrap.revision,
                    "documentId": plan_a.bootstrap.shell_state.document_id,
                    "rawHref": "sub/b.md"
                }),
                |plan_b| {
                    assert!(!plan_b.bootstrap.shell_state.pinned);
                    spawned_b = plan_b.label.clone();
                    Ok(())
                },
            );
            assert!(nested.is_ok());
            assert_ne!(spawned_b, plan_a.label);

            let boot_b = reg.bootstrap_for(&spawned_b);
            if b_pin {
                let r = reg.set_pinned(
                    &spawned_b,
                    &json!({
                        "v": 2,
                        "id": generate_uuid_v4(),
                        "sessionId": boot_b.session_id,
                        "revision": boot_b.revision,
                        "pinned": true
                    }),
                    |desired, _| Ok(desired),
                );
                assert!(r.is_ok());
            }

            // Focusing A never closes B; focusing B never closes A.
            reg.on_window_focused(&plan_a.label);
            assert!(reg.is_window_visible(&plan_a.label));
            assert!(reg.is_window_visible(&spawned_b));
            reg.on_window_focused(&spawned_b);
            assert!(reg.is_window_visible(&plan_a.label));
            assert!(reg.is_window_visible(&spawned_b));

            let _ = reg.passive_dismiss_all_eligible(ShellCloseReason::OutsideClick);
            let survivors = reg.visible_labels();
            let mut expected = Vec::new();
            if a_pin {
                expected.push(plan_a.label.clone());
            }
            if b_pin {
                expected.push(spawned_b.clone());
            }
            expected.sort();
            assert_eq!(survivors, expected);
            let _ = fs::remove_dir_all(&base);
        }

        // Wayland / compositor refusal reports UNSUPPORTED and preserves prior unpinned state.
        let (base, _root, data_dir, doc_a, _doc_b, _out) = temp_workspace("refusal");
        let reg = WindowRegistry::new(&data_dir);
        let plan_a = reg
            .open_root(None, &doc_a, OpenVia::ExplicitPath, LaunchKind::Explicit)
            .expect("open A");
        let refused = reg.set_pinned(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "pinned": true
            }),
            |_desired, _prev| Err(ShellErrorCode::Unsupported),
        );
        assert_eq!(refused.error_code(), Some(ShellErrorCode::Unsupported));
        assert!(!reg.is_window_pinned(&plan_a.label));
        assert!(!reg.bootstrap_for(&plan_a.label).capabilities.can_pin);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn trigger_close_nested_sandbox_and_save_copy_enforced_per_window() {
        let (base, root, data_dir, doc_a, _doc_b, _outside) = temp_workspace("full-flow");
        let reg = WindowRegistry::new(&data_dir);

        // Open A via manager trigger, open nested B, pin B.
        let plan_a = match reg.toggle_manager_trigger(&doc_a).expect("toggle open") {
            TriggerToggleOutcome::Opened(p) => p,
            _ => panic!("expected Opened"),
        };
        let mut label_b = String::new();
        let ok_nested = reg.open_nested_markdown(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "documentId": plan_a.bootstrap.shell_state.document_id,
                "rawHref": "sub/b.md"
            }),
            |plan| {
                label_b = plan.label.clone();
                Ok(())
            },
        );
        assert!(ok_nested.is_ok());

        let boot_b = reg.bootstrap_for(&label_b);
        assert!(reg
            .set_pinned(
                &label_b,
                &json!({
                    "v": 2,
                    "id": generate_uuid_v4(),
                    "sessionId": boot_b.session_id,
                    "revision": boot_b.revision,
                    "pinned": true
                }),
                |d, _| Ok(d),
            )
            .is_ok());

        // Path traversal rejected without spawning a window
        let mut spawned_bad = false;
        let escaped = reg.open_nested_markdown(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "documentId": plan_a.bootstrap.shell_state.document_id,
                "rawHref": "../outside.md"
            }),
            |_| {
                spawned_bad = true;
                Ok(())
            },
        );
        assert_eq!(escaped.error_code(), Some(ShellErrorCode::OutsideRoot));
        assert!(!spawned_bad);

        // Manager trigger toggle closes ONLY unpinned A, leaving pinned B alive!
        match reg.toggle_manager_trigger(&doc_a).expect("toggle close") {
            TriggerToggleOutcome::Closed(lbl) => assert_eq!(lbl, plan_a.label),
            _ => panic!("expected Closed"),
        }
        assert!(!reg.is_window_visible(&plan_a.label));
        assert!(reg.is_window_visible(&label_b));

        // Chunked save_copy on surviving pinned B writes atomically & verifies SHA-256
        let ticket = generate_uuid_v4();
        let part1: Vec<u8> = b"<!doctype html><html>".to_vec();
        let part2: Vec<u8> = b"<body>Copy</body></html>".to_vec();
        let dest = root.join("copy.html");

        let staged = reg.save_copy(
            &label_b,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": boot_b.session_id,
                "revision": boot_b.revision,
                "ticket": ticket,
                "suggestedName": "CON",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": part1,
                "final": false
            }),
            |_, _, _| panic!("dialog must not open before final chunk"),
        );
        assert!(matches!(
            staged,
            ShellReply::Ok { value, .. } if value.outcome == SaveCopyOutcome::Staged
        ));

        let mut seen_name = String::new();
        let saved = reg.save_copy(
            &label_b,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": boot_b.session_id,
                "revision": boot_b.revision,
                "ticket": ticket,
                "suggestedName": "CON",
                "mediaType": "text/html",
                "offset": part1.len(),
                "bytes": part2,
                "final": true
            }),
            |suggested, media, initial_dir| {
                seen_name = suggested.to_string();
                assert_eq!(media, "text/html");
                assert!(initial_dir.is_some());
                SaveDialogChoice::Selected(dest.clone())
            },
        );
        assert!(matches!(
            saved,
            ShellReply::Ok { value, .. }
                if value.outcome == SaveCopyOutcome::Saved
                    && value.saved_path.as_deref() == Some(dest.to_string_lossy().as_ref())
        ));
        assert_eq!(seen_name, "document.html");
        assert_eq!(
            fs::read_to_string(&dest).unwrap(),
            "<!doctype html><html><body>Copy</body></html>"
        );

        // Cancelled save_copy returns Cancelled and leaves no stray file
        let cancelled = reg.save_copy(
            &label_b,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": boot_b.session_id,
                "revision": boot_b.revision,
                "ticket": generate_uuid_v4(),
                "suggestedName": "cancel.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": b"x".to_vec(),
                "final": true
            }),
            |_, _, _| SaveDialogChoice::Cancelled,
        );
        assert!(matches!(
            cancelled,
            ShellReply::Ok { value, .. } if value.outcome == SaveCopyOutcome::Cancelled
        ));

        // Attempting to overwrite source .md of B is denied!
        let doc_b = root.join("sub").join("b.md");
        let overwrite = reg.save_copy(
            &label_b,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": boot_b.session_id,
                "revision": boot_b.revision,
                "ticket": generate_uuid_v4(),
                "suggestedName": "b.html",
                "mediaType": "text/html",
                "offset": 0,
                "bytes": b"hijack".to_vec(),
                "final": true
            }),
            |_, _, _| SaveDialogChoice::Selected(doc_b.clone()),
        );
        assert_eq!(overwrite.error_code(), Some(ShellErrorCode::OutsideRoot));
        assert!(fs::read_to_string(&doc_b).unwrap().contains("# Doc B"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn enforces_request_dedup_document_ownership_and_pin_vs_dirty_close_guards() {
        let (base, _root, data_dir, doc_a, doc_b, _out) = temp_workspace("guards");
        let reg = WindowRegistry::new(&data_dir);

        let plan_a = reg
            .open_root(None, &doc_a, OpenVia::ExplicitPath, LaunchKind::Explicit)
            .expect("open A");
        let plan_b = reg
            .open_root(None, &doc_b, OpenVia::ExplicitPath, LaunchKind::Explicit)
            .expect("open B");

        // Window B cannot patch window A's documentId
        let doc_a_id = plan_a.bootstrap.shell_state.document_id.clone().unwrap();
        let fp_a = plan_a.bootstrap.shell_state.fingerprint.unwrap();
        let cross_patch = reg
            .apply_diagram_patch(
                &plan_b.label,
                &doc_a_id,
                fp_a,
                &json!({ "fenceIndex": 0, "mallard": { "layout": "x" } }),
            )
            .expect("cross patch rejected");
        assert_eq!(cross_patch.status, SaveStatus::Rejected);

        // Request ID deduplication: identical args replay cached reply; mutated args fail INVALID
        let dup_id = generate_uuid_v4();
        let pin_req = json!({
            "v": 2,
            "id": dup_id,
            "sessionId": plan_a.bootstrap.session_id,
            "revision": plan_a.bootstrap.revision,
            "pinned": true
        });
        let first = reg.set_pinned(&plan_a.label, &pin_req, |d, _| Ok(d));
        assert!(first.is_ok());
        let replay = reg.set_pinned(&plan_a.label, &pin_req, |_, _| panic!("must use cache"));
        assert_eq!(first, replay);
        let mutated = reg.set_pinned(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": dup_id,
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "pinned": false
            }),
            |d, _| Ok(d),
        );
        assert_eq!(mutated.error_code(), Some(ShellErrorCode::Invalid));

        // Pinned window A refuses Space close, accepts explicit Escape close
        let (space_reply, space_close, _) = reg.request_preview_close(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "reason": "space"
            }),
        );
        assert!(space_reply.is_ok());
        assert!(!space_close);
        assert!(reg.is_window_visible(&plan_a.label));

        let (esc_reply, esc_close, _) = reg.request_preview_close(
            &plan_a.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_a.bootstrap.session_id,
                "revision": plan_a.bootstrap.revision,
                "reason": "escape"
            }),
        );
        assert!(esc_reply.is_ok());
        assert!(esc_close);

        // Dirty editing state on B blocks both passive dismissal and OS close
        assert!(reg
            .set_editing_state(
                &plan_b.label,
                &json!({
                    "v": 2,
                    "id": generate_uuid_v4(),
                    "sessionId": plan_b.bootstrap.session_id,
                    "revision": plan_b.bootstrap.revision,
                    "editing": true,
                    "dirty": true,
                    "saving": false
                }),
            )
            .is_ok());
        assert!(!reg.can_close_window(&plan_b.label));
        assert!(reg
            .passive_dismiss_all_eligible(ShellCloseReason::OutsideClick)
            .is_empty());
        assert!(reg.is_window_visible(&plan_b.label));

        // Pin -> unpin on a manager-triggered window restores trigger ownership and keeps seq monotonic.
        let plan_m = reg
            .open_root(None, &doc_a, OpenVia::Space, LaunchKind::Manager)
            .expect("open manager window");
        assert!(reg.has_eligible_unpinned_trigger());
        let pin_ok = reg.set_pinned(
            &plan_m.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_m.bootstrap.session_id,
                "revision": plan_m.bootstrap.revision,
                "pinned": true
            }),
            |d, _| Ok(d),
        );
        assert!(pin_ok.is_ok());
        assert!(reg.is_window_pinned(&plan_m.label));
        assert!(!reg.has_eligible_unpinned_trigger());

        let unpin_ok = reg.set_pinned(
            &plan_m.label,
            &json!({
                "v": 2,
                "id": generate_uuid_v4(),
                "sessionId": plan_m.bootstrap.session_id,
                "revision": plan_m.bootstrap.revision,
                "pinned": false
            }),
            |d, _| Ok(d),
        );
        assert!(unpin_ok.is_ok());
        assert!(!reg.is_window_pinned(&plan_m.label));
        assert!(reg.has_eligible_unpinned_trigger());

        let _ = fs::remove_dir_all(&base);
    }
}
