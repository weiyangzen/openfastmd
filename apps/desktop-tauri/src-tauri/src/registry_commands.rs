use std::path::Path;

use fastmd_contracts::shell_v2::{
    extract_request_id, is_valid_media_type, is_valid_suggested_name, is_valid_uuid,
    parse_strict_request, validate_envelope, AcceptedAck, AdjustWidthTierRequest, LaunchKind,
    LayoutAck, OpenNestedAck, OpenNestedMarkdownRequest, PinAck, ReaderReadyRequest,
    RequestPreviewCloseRequest, SaveCopyAck, SaveCopyOutcome, SaveCopyRequest,
    SetEditingStateRequest, SetPinnedRequest, ShellCloseReason, ShellErrorCode, ShellReply,
    ToggleBackgroundModeRequest, MAX_COPY_CHUNK_BYTES, MAX_COPY_TOTAL_BYTES,
};
use fastmd_contracts::wire::OpenVia;
use fastmd_contracts::PREVIEW_WIDTH_TIERS_PX;
use fastmd_core::nested_link::resolve_nested_markdown;
use fastmd_core::save_copy::atomic_write_copy;
use fastmd_render::clamped_width_tier_index;
use serde_json::Value;

use crate::bridge::build_document_opened_bridge_event;
use crate::registry::{
    check_cached, generate_uuid_v4, store_cached, Life, OpenedWindowPlan, WindowRegistry,
    WindowSession,
};
use crate::save_dialog::SaveDialogChoice;

impl WindowRegistry {
    pub fn reader_ready(&self, label: &str, raw_request: &Value) -> ShellReply<AcceptedAck> {
        let req_id = extract_request_id(raw_request);
        let req: ReaderReadyRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(label) else {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        };
        if sess.session_id != req.session_id || sess.revision != req.revision {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }
        ShellReply::ok(
            req.id,
            AcceptedAck {
                seq: sess.seq,
                accepted: req.seq <= sess.seq,
            },
        )
    }

    pub fn set_editing_state(&self, label: &str, raw_request: &Value) -> ShellReply<AcceptedAck> {
        let req_id = extract_request_id(raw_request);
        let req: SetEditingStateRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        let fp = format!("set_editing_state:{raw_request}");
        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(label) else {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        };
        if let Some(reply) = check_cached::<AcceptedAck>(sess, &req.id, &fp) {
            return reply;
        }
        if sess.session_id != req.session_id || sess.revision != req.revision {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }
        sess.editing = req.editing;
        sess.dirty = req.dirty;
        sess.saving = req.saving;
        sess.seq += 1;
        sess.shell.seq = Some(sess.seq);
        let reply = ShellReply::ok(
            req.id.clone(),
            AcceptedAck {
                seq: sess.seq,
                accepted: true,
            },
        );
        store_cached(sess, req.id, fp, &reply);
        reply
    }

    pub fn adjust_width_tier(&self, label: &str, raw_request: &Value) -> ShellReply<LayoutAck> {
        let req_id = extract_request_id(raw_request);
        let req: AdjustWidthTierRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        if req.delta != -1 && req.delta != 1 {
            return ShellReply::err(&req.id, ShellErrorCode::Invalid, false);
        }
        let fp = format!("adjust_width_tier:{raw_request}");
        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(label) else {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        };
        if let Some(reply) = check_cached::<LayoutAck>(sess, &req.id, &fp) {
            return reply;
        }
        if sess.session_id != req.session_id || sess.revision != req.revision {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }
        if sess.editing || sess.saving {
            return ShellReply::err(&req.id, ShellErrorCode::Busy, true);
        }
        let next_idx = clamped_width_tier_index(
            sess.shell.selected_width_tier_index as isize + req.delta as isize,
        );
        sess.shell.selected_width_tier_index = next_idx;
        sess.seq += 1;
        sess.shell.seq = Some(sess.seq);
        let reply = ShellReply::ok(
            req.id.clone(),
            LayoutAck {
                seq: sess.seq,
                selected_width_tier_index: next_idx,
                actual_width: PREVIEW_WIDTH_TIERS_PX[next_idx],
                background_mode: sess.shell.background_mode,
            },
        );
        store_cached(sess, req.id, fp, &reply);
        reply
    }

    pub fn toggle_background_mode(&self, label: &str, raw_request: &Value) -> ShellReply<LayoutAck> {
        let req_id = extract_request_id(raw_request);
        let req: ToggleBackgroundModeRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        let fp = format!("toggle_background_mode:{raw_request}");
        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(label) else {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        };
        if let Some(reply) = check_cached::<LayoutAck>(sess, &req.id, &fp) {
            return reply;
        }
        if sess.session_id != req.session_id || sess.revision != req.revision {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }
        if sess.editing || sess.saving {
            return ShellReply::err(&req.id, ShellErrorCode::Busy, true);
        }
        sess.shell.background_mode = sess.shell.background_mode.opposite();
        sess.seq += 1;
        sess.shell.seq = Some(sess.seq);
        let reply = ShellReply::ok(
            req.id.clone(),
            LayoutAck {
                seq: sess.seq,
                selected_width_tier_index: sess.shell.selected_width_tier_index,
                actual_width: PREVIEW_WIDTH_TIERS_PX[sess.shell.selected_width_tier_index],
                background_mode: sess.shell.background_mode,
            },
        );
        store_cached(sess, req.id, fp, &reply);
        reply
    }

    pub fn request_preview_close(
        &self,
        label: &str,
        raw_request: &Value,
    ) -> (ShellReply<AcceptedAck>, bool, Option<ShellCloseReason>) {
        let req_id = extract_request_id(raw_request);
        let req: RequestPreviewCloseRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return (ShellReply::err(&req_id, code, false), false, None),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return (ShellReply::err(&req.id, code, false), false, None);
        }
        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(label) else {
            return (ShellReply::err(&req.id, ShellErrorCode::Stale, false), false, None);
        };
        if sess.session_id != req.session_id || sess.revision != req.revision {
            return (ShellReply::err(&req.id, ShellErrorCode::Stale, false), false, None);
        }
        let can_close = if sess.editing || sess.dirty || sess.saving {
            false
        } else if req.reason == ShellCloseReason::Space && sess.shell.pinned {
            false
        } else if req.reason.is_passive_dismissal()
            && (sess.shell.pinned || sess.modal_depth > 0 || sess.pending_pin.is_some())
        {
            false
        } else {
            true
        };
        sess.seq += 1;
        sess.shell.seq = Some(sess.seq);
        let seq = sess.seq;
        if can_close {
            sess.life = Life::Hiding;
            if inner.trigger.as_deref() == Some(label) {
                inner.trigger = None;
            }
            if inner.focused.as_deref() == Some(label) {
                inner.focused = None;
            }
        }
        (
            ShellReply::ok(
                req.id,
                AcceptedAck {
                    seq,
                    accepted: can_close,
                },
            ),
            can_close,
            Some(req.reason),
        )
    }

    /// Applies `set_pinned` to `caller_label` ONLY, releasing the registry lock before invoking
    /// `apply_native_topmost`. Reports explicit refusal (`UNSUPPORTED`) if compositor declines.
    pub fn set_pinned<F>(
        &self,
        caller_label: &str,
        raw_request: &Value,
        apply_native_topmost: F,
    ) -> ShellReply<PinAck>
    where
        F: FnOnce(bool, bool) -> Result<bool, ShellErrorCode>,
    {
        let req_id = extract_request_id(raw_request);
        let req: SetPinnedRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        let fp = format!("set_pinned:{raw_request}");

        let previous_pinned: bool;
        {
            let mut inner = self.inner.lock().expect("window registry lock");
            let Some(sess) = inner.sessions.get_mut(caller_label) else {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            };
            if let Some(reply) = check_cached::<PinAck>(sess, &req.id, &fp) {
                return reply;
            }
            if sess.session_id != req.session_id || sess.revision != req.revision {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            }
            if sess.pending_pin.is_some() {
                return ShellReply::err(&req.id, ShellErrorCode::Busy, true);
            }
            previous_pinned = sess.shell.pinned;
            sess.pending_pin = Some((req.id.clone(), req.pinned));
        }

        let native_outcome = apply_native_topmost(req.pinned, previous_pinned);

        let mut inner = self.inner.lock().expect("window registry lock");
        let Some(sess) = inner.sessions.get_mut(caller_label) else {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        };
        let matches_pending = sess
            .pending_pin
            .as_ref()
            .is_some_and(|(pid, _)| pid == &req.id);
        sess.pending_pin = None;
        if !matches_pending || sess.session_id != req.session_id {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }

        match native_outcome {
            Ok(confirmed_pinned) => {
                let launch = sess.launch;
                sess.shell.pinned = confirmed_pinned;
                sess.seq += 1;
                sess.shell.seq = Some(sess.seq);
                let reply = ShellReply::ok(
                    req.id.clone(),
                    PinAck {
                        pinned: confirmed_pinned,
                        seq: sess.seq,
                    },
                );
                store_cached(sess, req.id, fp, &reply);
                if confirmed_pinned && inner.trigger.as_deref() == Some(caller_label) {
                    inner.trigger = None;
                } else if !confirmed_pinned
                    && launch == LaunchKind::Manager
                    && inner.trigger.is_none()
                {
                    inner.trigger = Some(caller_label.to_string());
                }
                reply
            }
            Err(code) => {
                sess.shell.pinned = previous_pinned;
                if code == ShellErrorCode::Unsupported {
                    sess.shell_caps.can_pin = false;
                }
                let reply = ShellReply::err(&req.id, code, code == ShellErrorCode::Io);
                store_cached(sess, req.id, fp, &reply);
                reply
            }
        }
    }

    /// Validates a relative `.md` link from `caller_label`, performs path sandbox check and file
    /// I/O OUTSIDE the registry lock, and spawns an independent unpinned peer (`preview-<n>`).
    pub fn open_nested_markdown<F>(
        &self,
        caller_label: &str,
        raw_request: &Value,
        spawn_peer: F,
    ) -> ShellReply<OpenNestedAck>
    where
        F: FnOnce(&OpenedWindowPlan) -> Result<(), ShellErrorCode>,
    {
        let req_id = extract_request_id(raw_request);
        let req: OpenNestedMarkdownRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        if req.document_id.is_empty() || req.document_id.len() > 4096 {
            return ShellReply::err(&req.id, ShellErrorCode::Invalid, false);
        }
        let fp = format!("open_nested_markdown:{raw_request}");

        let (source_path, authorized_root, width_tier, bg_mode, transfer_token);
        {
            let mut inner = self.inner.lock().expect("window registry lock");
            let Some(sess) = inner.sessions.get(caller_label) else {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            };
            if let Some(reply) = check_cached::<OpenNestedAck>(sess, &req.id, &fp) {
                return reply;
            }
            if sess.session_id != req.session_id
                || sess.revision != req.revision
                || sess.shell.document_id.as_deref() != Some(req.document_id.as_str())
            {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            }
            let (Some(src), Some(root)) = (sess.document_path.clone(), sess.authorized_root.clone())
            else {
                return ShellReply::err(&req.id, ShellErrorCode::GrantRequired, false);
            };
            source_path = src;
            authorized_root = root;
            width_tier = sess.shell.selected_width_tier_index;
            bg_mode = sess.shell.background_mode;
            transfer_token = generate_uuid_v4();
            inner.transfers.insert(transfer_token.clone());
        }

        let resolved = match resolve_nested_markdown(&req.raw_href, &source_path, &authorized_root) {
            Ok(r) => r,
            Err(code) => {
                self.finish_transfer(&transfer_token);
                return self.cache_and_return_err(caller_label, req.id, fp, code, false);
            }
        };

        let opened = {
            let mut svc = match self.services.lock() {
                Ok(g) => g,
                Err(_) => {
                    self.finish_transfer(&transfer_token);
                    return ShellReply::err(&req.id, ShellErrorCode::Io, true);
                }
            };
            match svc.open_document(&resolved.path, OpenVia::ExplicitPath) {
                Ok(s) => s,
                Err(_) => {
                    self.finish_transfer(&transfer_token);
                    return self.cache_and_return_err(
                        caller_label,
                        req.id,
                        fp,
                        ShellErrorCode::Io,
                        false,
                    );
                }
            }
        };
        let bridge_event = build_document_opened_bridge_event("evt-open", &opened).ok();

        let plan = {
            let mut inner = self.inner.lock().expect("window registry lock");
            let new_label = inner.allocate_peer_label(false);
            let mut child = WindowSession::new(LaunchKind::Nested);
            child.life = Life::Visible;
            child.revision = 1;
            child.seq = 1;
            child.authorized_root = Some(authorized_root);
            child.document_path = Some(opened.canonical_path);
            child.shell_caps.can_open_nested = true;
            child.caps.can_persist_preview_edits = true;
            child.shell.session_id = Some(child.session_id.clone());
            child.shell.revision = Some(child.revision);
            child.shell.seq = Some(child.seq);
            child.shell.document_id = Some(opened.document_id);
            child.shell.writable = true;
            child.shell.document_title = opened.display_name;
            child.shell.markdown = opened.text;
            child.shell.fingerprint = Some(opened.fingerprint);
            child.shell.content_base_url = Some("fastmd-local://document/".to_string());
            child.shell.source_document_path = Some(opened.redacted_path);
            child.shell.pinned = false;
            child.shell.selected_width_tier_index = width_tier;
            child.shell.background_mode = bg_mode;
            child.last_opened_bridge_event = bridge_event.clone();

            let boot = child.bootstrap_dto();
            inner.sessions.insert(new_label.clone(), child);
            inner.focused = Some(new_label.clone());
            inner.focus_epoch += 1;

            OpenedWindowPlan {
                label: new_label,
                bootstrap: boot,
                bridge_event,
            }
        };

        let spawn_result = spawn_peer(&plan);
        self.finish_transfer(&transfer_token);

        match spawn_result {
            Ok(()) => {
                let mut inner = self.inner.lock().expect("window registry lock");
                let reply = ShellReply::ok(req.id.clone(), OpenNestedAck { opened: true });
                if let Some(caller) = inner.sessions.get_mut(caller_label) {
                    store_cached(caller, req.id, fp, &reply);
                }
                reply
            }
            Err(code) => {
                let mut inner = self.inner.lock().expect("window registry lock");
                inner.sessions.remove(&plan.label);
                if inner.focused.as_deref() == Some(&plan.label) {
                    inner.focused = Some(caller_label.to_string());
                }
                let reply = ShellReply::err(&req.id, code, false);
                if let Some(caller) = inner.sessions.get_mut(caller_label) {
                    store_cached(caller, req.id, fp, &reply);
                }
                reply
            }
        }
    }

    /// Handles chunked neutral `save_copy` staging, native save dialog selection (outside lock),
    /// SHA-256 verification, source `.md` overwrite refusal, and atomic file write.
    pub fn save_copy<F>(
        &self,
        caller_label: &str,
        raw_request: &Value,
        prompt_destination: F,
    ) -> ShellReply<SaveCopyAck>
    where
        F: FnOnce(&str, &str, Option<&Path>) -> SaveDialogChoice,
    {
        let req_id = extract_request_id(raw_request);
        let req: SaveCopyRequest = match parse_strict_request(raw_request) {
            Ok(r) => r,
            Err(code) => return ShellReply::err(&req_id, code, false),
        };
        if let Err(code) = validate_envelope(req.v, &req.id, &req.session_id) {
            return ShellReply::err(&req.id, code, false);
        }
        if !is_valid_uuid(&req.ticket)
            || !is_valid_suggested_name(&req.suggested_name)
            || !is_valid_media_type(&req.media_type)
            || req.bytes.len() > MAX_COPY_CHUNK_BYTES
        {
            return ShellReply::err(&req.id, ShellErrorCode::Invalid, false);
        }
        if req.offset.saturating_add(req.bytes.len()) > MAX_COPY_TOTAL_BYTES {
            return ShellReply::err(&req.id, ShellErrorCode::TooLarge, false);
        }

        let fp = format!(
            "save_copy:{}:{}:{}:{}",
            req.ticket, req.offset, req.bytes.len(), req.is_final
        );

        let (payload, source_path);
        {
            let mut inner = self.inner.lock().expect("window registry lock");
            let Some(sess) = inner.sessions.get_mut(caller_label) else {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            };
            if let Some(reply) = check_cached::<SaveCopyAck>(sess, &req.id, &fp) {
                return reply;
            }
            if sess.session_id != req.session_id || sess.revision != req.revision {
                return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
            }
            match sess.save_copy_staging.append_chunk(
                &req.ticket,
                req.revision,
                &req.suggested_name,
                &req.media_type,
                req.offset,
                &req.bytes,
                req.is_final,
            ) {
                Ok(None) => {
                    let reply = ShellReply::ok(
                        req.id.clone(),
                        SaveCopyAck {
                            outcome: SaveCopyOutcome::Staged,
                            saved_path: None,
                        },
                    );
                    store_cached(sess, req.id, fp, &reply);
                    return reply;
                }
                Ok(Some(staged)) => {
                    sess.modal_depth += 1;
                    payload = staged;
                    source_path = sess.document_path.clone();
                }
                Err(code) => {
                    let reply = ShellReply::err(&req.id, code, false);
                    store_cached(sess, req.id, fp, &reply);
                    return reply;
                }
            }
        }

        let initial_dir = source_path.as_deref().and_then(Path::parent);
        let choice = prompt_destination(&payload.suggested_filename, &payload.media_type, initial_dir);

        let still_valid = {
            let mut inner = self.inner.lock().expect("window registry lock");
            if let Some(sess) = inner.sessions.get_mut(caller_label) {
                sess.modal_depth = sess.modal_depth.saturating_sub(1);
                sess.life == Life::Visible
                    && sess.session_id == req.session_id
                    && sess.revision == req.revision
            } else {
                false
            }
        };
        if !still_valid {
            return ShellReply::err(&req.id, ShellErrorCode::Stale, false);
        }

        let final_reply = match choice {
            SaveDialogChoice::Cancelled => ShellReply::ok(
                req.id.clone(),
                SaveCopyAck {
                    outcome: SaveCopyOutcome::Cancelled,
                    saved_path: None,
                },
            ),
            SaveDialogChoice::Unsupported => {
                ShellReply::err(&req.id, ShellErrorCode::Unsupported, false)
            }
            SaveDialogChoice::Selected(dest_path) => {
                match atomic_write_copy(&dest_path, &payload, source_path.as_deref()) {
                    Ok(()) => ShellReply::ok(
                        req.id.clone(),
                        SaveCopyAck {
                            outcome: SaveCopyOutcome::Saved,
                            saved_path: Some(dest_path.to_string_lossy().into_owned()),
                        },
                    ),
                    Err(code) => ShellReply::err(&req.id, code, false),
                }
            }
        };

        let mut inner = self.inner.lock().expect("window registry lock");
        if let Some(sess) = inner.sessions.get_mut(caller_label) {
            store_cached(sess, req.id, fp, &final_reply);
        }
        final_reply
    }
}
