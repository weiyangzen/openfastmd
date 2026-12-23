use std::collections::hash_map::RandomState;
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{BuildHasher, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use fastmd_contracts::shell_v2::{
    LaunchKind, ShellCapabilitiesV2, ShellCloseReason, ShellErrorCode, ShellReply,
};
use fastmd_contracts::wire::{Fingerprint, OpenVia, SaveResult, SaveStatus};
use fastmd_core::save_copy::SaveCopyStagingStore;
use serde_json::Value;

use crate::bridge::{build_document_opened_bridge_event, HostBridgeBackend};
use crate::shell::{BootstrapPayloadDto, HostCapabilitiesDto, ShellStateDto};

#[cfg(test)]
use fastmd_contracts::wire::DocumentOpened;

const REQUEST_CACHE_CAP: usize = 64;
static UUID_COUNTER: AtomicU64 = AtomicU64::new(1);

pub fn generate_uuid_v4() -> String {
    let mut bytes = [0u8; 16];
    let now_nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = UUID_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id() as u64;

    let rs1 = RandomState::new();
    let mut h1 = rs1.build_hasher();
    h1.write_u128(now_nanos);
    h1.write_u64(seq);
    h1.write_u64(pid);
    let lo = h1.finish();

    let rs2 = RandomState::new();
    let mut h2 = rs2.build_hasher();
    h2.write_u64(lo);
    h2.write_u64(seq.wrapping_mul(0x9e37_79b9_7f4a_7c15));
    let hi = h2.finish();

    bytes[0..8].copy_from_slice(&lo.to_be_bytes());
    bytes[8..16].copy_from_slice(&hi.to_be_bytes());
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5], bytes[6], bytes[7],
        bytes[8], bytes[9], bytes[10], bytes[11],
        bytes[12], bytes[13], bytes[14], bytes[15]
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Life {
    Creating,
    Visible,
    Hiding,
    Disposed,
}

#[derive(Debug, Default)]
pub(crate) struct RequestReplyCache {
    entries: VecDeque<(String, String, Value)>,
}

pub(crate) enum CacheLookup {
    Miss,
    Hit(Value),
    Mismatch,
}

impl RequestReplyCache {
    pub(crate) fn lookup(&self, id: &str, fingerprint: &str) -> CacheLookup {
        for (eid, fp, reply) in &self.entries {
            if eid == id {
                return if fp == fingerprint {
                    CacheLookup::Hit(reply.clone())
                } else {
                    CacheLookup::Mismatch
                };
            }
        }
        CacheLookup::Miss
    }

    pub(crate) fn store(&mut self, id: String, fingerprint: String, reply: Value) {
        self.entries.retain(|(eid, _, _)| eid != &id);
        self.entries.push_back((id, fingerprint, reply));
        while self.entries.len() > REQUEST_CACHE_CAP {
            self.entries.pop_front();
        }
    }
}

#[derive(Debug)]
pub struct WindowSession {
    pub session_id: String,
    pub launch: LaunchKind,
    pub life: Life,
    pub seq: u64,
    pub revision: u64,
    pub shell: ShellStateDto,
    pub caps: HostCapabilitiesDto,
    pub shell_caps: ShellCapabilitiesV2,
    pub document_path: Option<PathBuf>,
    pub authorized_root: Option<PathBuf>,
    pub editing: bool,
    pub dirty: bool,
    pub saving: bool,
    pub modal_depth: u32,
    pub pending_pin: Option<(String, bool)>,
    pub(crate) requests: RequestReplyCache,
    pub(crate) save_copy_staging: SaveCopyStagingStore,
    pub last_opened_bridge_event: Option<Value>,
}

impl WindowSession {
    pub(crate) fn new(launch: LaunchKind) -> Self {
        let session_id = generate_uuid_v4();
        let shell = ShellStateDto::empty(session_id.clone(), 0, 0);
        Self {
            session_id,
            launch,
            life: Life::Creating,
            seq: 0,
            revision: 0,
            shell,
            caps: HostCapabilitiesDto::default_desktop(false),
            shell_caps: ShellCapabilitiesV2 {
                can_pin: true,
                can_open_nested: false,
                can_resize: true,
                can_save_copy: true,
            },
            document_path: None,
            authorized_root: None,
            editing: false,
            dirty: false,
            saving: false,
            modal_depth: 0,
            pending_pin: None,
            requests: RequestReplyCache::default(),
            save_copy_staging: SaveCopyStagingStore::new(),
            last_opened_bridge_event: None,
        }
    }

    pub fn bootstrap_dto(&self) -> BootstrapPayloadDto {
        BootstrapPayloadDto::from_parts(
            self.session_id.clone(),
            self.revision,
            self.seq,
            self.launch,
            self.shell_caps,
            self.shell.clone(),
            self.caps.clone(),
        )
    }

    pub(crate) fn is_eligible_for_passive_hide(&self) -> bool {
        self.life == Life::Visible
            && !self.shell.pinned
            && !self.editing
            && !self.dirty
            && !self.saving
            && self.modal_depth == 0
            && self.pending_pin.is_none()
    }
}

#[derive(Debug)]
pub(crate) struct RegistryInner {
    pub(crate) sessions: HashMap<String, WindowSession>,
    pub(crate) focused: Option<String>,
    pub(crate) trigger: Option<String>,
    pub(crate) focus_epoch: u64,
    pub(crate) transfers: HashSet<String>,
    next_window_seq: u64,
    initial_preview_claimed: bool,
}

impl RegistryInner {
    fn new() -> Self {
        let mut sessions = HashMap::new();
        sessions.insert("preview".to_string(), WindowSession::new(LaunchKind::Explicit));
        Self {
            sessions,
            focused: None,
            trigger: None,
            focus_epoch: 0,
            transfers: HashSet::new(),
            next_window_seq: 1,
            initial_preview_claimed: false,
        }
    }

    pub(crate) fn allocate_peer_label(&mut self, allow_initial_preview: bool) -> String {
        if allow_initial_preview && !self.initial_preview_claimed {
            self.initial_preview_claimed = true;
            return "preview".to_string();
        }
        loop {
            let seq = self.next_window_seq;
            self.next_window_seq += 1;
            let candidate = format!("preview-{seq}");
            if !self.sessions.contains_key(&candidate) {
                return candidate;
            }
        }
    }
}

#[derive(Debug)]
pub struct OpenedWindowPlan {
    pub label: String,
    pub bootstrap: BootstrapPayloadDto,
    pub bridge_event: Option<Value>,
}

#[derive(Debug)]
pub enum TriggerToggleOutcome {
    Closed(String),
    Opened(OpenedWindowPlan),
    IgnoredBusy,
}

#[derive(Debug)]
pub struct WindowRegistry {
    pub(crate) inner: Mutex<RegistryInner>,
    pub(crate) services: Arc<Mutex<HostBridgeBackend>>,
}

impl WindowRegistry {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            inner: Mutex::new(RegistryInner::new()),
            services: Arc::new(Mutex::new(HostBridgeBackend::new(data_dir))),
        }
    }

    pub fn bootstrap_for(&self, label: &str) -> BootstrapPayloadDto {
        let mut inner = self.inner.lock().expect("window registry lock");
        let session = inner
            .sessions
            .entry(label.to_string())
            .or_insert_with(|| WindowSession::new(LaunchKind::Explicit));
        session.bootstrap_dto()
    }

    /// Opens a root Markdown document without holding the `WindowRegistry` lock during disk I/O.
    pub fn open_root(
        &self,
        preferred_label: Option<&str>,
        path: &Path,
        via: OpenVia,
        launch: LaunchKind,
    ) -> Result<OpenedWindowPlan, String> {
        let opened = {
            let mut svc = self.services.lock().map_err(|_| "services poisoned".to_string())?;
            svc.open_document(path, via)?
        };
        let bridge_event = build_document_opened_bridge_event("evt-open", &opened).ok();
        let authorized_root = opened.canonical_path.parent().map(PathBuf::from);

        let mut inner = self.inner.lock().map_err(|_| "registry poisoned".to_string())?;
        let label = match preferred_label {
            Some(l) if l == "preview" && !inner.initial_preview_claimed => {
                inner.initial_preview_claimed = true;
                l.to_string()
            }
            Some(l) => l.to_string(),
            None => inner.allocate_peer_label(true),
        };

        let session = inner
            .sessions
            .entry(label.clone())
            .or_insert_with(|| WindowSession::new(launch));
        session.launch = launch;
        session.life = Life::Visible;
        session.revision += 1;
        session.seq += 1;
        session.authorized_root = authorized_root.clone();
        session.document_path = Some(opened.canonical_path);
        session.save_copy_staging.invalidate_for_revision(session.revision);
        session.shell_caps.can_open_nested = authorized_root.is_some();
        session.caps.can_persist_preview_edits = true;
        session.shell.session_id = Some(session.session_id.clone());
        session.shell.revision = Some(session.revision);
        session.shell.seq = Some(session.seq);
        session.shell.document_id = Some(opened.document_id);
        session.shell.writable = true;
        session.shell.document_title = opened.display_name;
        session.shell.markdown = opened.text;
        session.shell.fingerprint = Some(opened.fingerprint);
        session.shell.content_base_url = Some("fastmd-local://document/".to_string());
        session.shell.source_document_path = Some(opened.redacted_path);
        session.shell.pinned = false;
        session.last_opened_bridge_event = bridge_event.clone();

        let bootstrap = session.bootstrap_dto();
        if launch == LaunchKind::Manager {
            inner.trigger = Some(label.clone());
        }
        inner.focused = Some(label.clone());
        inner.focus_epoch += 1;

        Ok(OpenedWindowPlan {
            label,
            bootstrap,
            bridge_event,
        })
    }

    pub fn open_recent_entry(&self, entry_id: &str) -> Result<OpenedWindowPlan, String> {
        let path = {
            let svc = self.services.lock().map_err(|_| "services poisoned".to_string())?;
            svc.recent_ledger
                .resolve_host_path(entry_id)
                .map(PathBuf::from)
                .ok_or_else(|| format!("unknown recent entry: {entry_id}"))?
        };
        self.open_root(None, &path, OpenVia::ExplicitPath, LaunchKind::Recent)
    }

    pub fn toggle_manager_trigger(&self, path: &Path) -> Result<TriggerToggleOutcome, String> {
        let action: Option<Result<String, ()>> = {
            let mut inner = self.inner.lock().map_err(|_| "registry poisoned".to_string())?;
            if let Some(trigger_label) = inner.trigger.clone() {
                if let Some(sess) = inner.sessions.get_mut(&trigger_label) {
                    if sess.life == Life::Visible {
                        if sess.shell.pinned {
                            inner.trigger = None;
                            None
                        } else if sess.editing || sess.dirty || sess.saving {
                            Some(Err(()))
                        } else {
                            sess.life = Life::Disposed;
                            inner.sessions.remove(&trigger_label);
                            inner.trigger = None;
                            if inner.focused.as_deref() == Some(&trigger_label) {
                                inner.focused = None;
                            }
                            Some(Ok(trigger_label))
                        }
                    } else {
                        inner.trigger = None;
                        None
                    }
                } else {
                    inner.trigger = None;
                    None
                }
            } else {
                None
            }
        };

        match action {
            Some(Err(())) => Ok(TriggerToggleOutcome::IgnoredBusy),
            Some(Ok(closed_label)) => Ok(TriggerToggleOutcome::Closed(closed_label)),
            None => {
                let plan = self.open_root(None, path, OpenVia::Space, LaunchKind::Manager)?;
                Ok(TriggerToggleOutcome::Opened(plan))
            }
        }
    }

    pub fn on_window_focused(&self, label: &str) {
        let mut inner = self.inner.lock().expect("window registry lock");
        if inner.sessions.contains_key(label) {
            inner.focused = Some(label.to_string());
            inner.focus_epoch += 1;
        }
    }

    pub fn can_close_window(&self, label: &str) -> bool {
        let inner = self.inner.lock().expect("window registry lock");
        inner
            .sessions
            .get(label)
            .is_none_or(|s| !s.editing && !s.dirty && !s.saving)
    }

    pub fn on_window_destroyed(&self, label: &str) {
        let mut inner = self.inner.lock().expect("window registry lock");
        inner.sessions.remove(label);
        if inner.focused.as_deref() == Some(label) {
            inner.focused = None;
        }
        if inner.trigger.as_deref() == Some(label) {
            inner.trigger = None;
        }
    }

    pub fn passive_dismiss_all_eligible(&self, _reason: ShellCloseReason) -> Vec<String> {
        let mut inner = self.inner.lock().expect("window registry lock");
        if !inner.transfers.is_empty() {
            return Vec::new();
        }
        let victims: Vec<String> = inner
            .sessions
            .iter()
            .filter(|(_, s)| s.is_eligible_for_passive_hide())
            .map(|(k, _)| k.clone())
            .collect();
        for label in &victims {
            if let Some(sess) = inner.sessions.get_mut(label) {
                sess.life = Life::Hiding;
            }
            if inner.trigger.as_deref() == Some(label.as_str()) {
                inner.trigger = None;
            }
            if inner.focused.as_deref() == Some(label.as_str()) {
                inner.focused = None;
            }
        }
        victims
    }

    pub fn dismiss_trigger_if_eligible(&self) -> Option<String> {
        let mut inner = self.inner.lock().expect("window registry lock");
        let trigger_label = inner.trigger.clone()?;
        let eligible = inner
            .sessions
            .get(&trigger_label)
            .is_some_and(WindowSession::is_eligible_for_passive_hide);
        if !eligible {
            return None;
        }
        if let Some(sess) = inner.sessions.get_mut(&trigger_label) {
            sess.life = Life::Hiding;
        }
        inner.trigger = None;
        if inner.focused.as_deref() == Some(trigger_label.as_str()) {
            inner.focused = None;
        }
        Some(trigger_label)
    }

    pub fn has_eligible_unpinned_trigger(&self) -> bool {
        let inner = self.inner.lock().expect("window registry lock");
        inner
            .trigger
            .as_deref()
            .and_then(|l| inner.sessions.get(l))
            .is_some_and(WindowSession::is_eligible_for_passive_hide)
    }

    pub fn is_window_visible(&self, label: &str) -> bool {
        let inner = self.inner.lock().expect("window registry lock");
        inner
            .sessions
            .get(label)
            .is_some_and(|s| s.life == Life::Visible)
    }

    pub fn is_window_pinned(&self, label: &str) -> bool {
        let inner = self.inner.lock().expect("window registry lock");
        inner
            .sessions
            .get(label)
            .is_some_and(|s| s.shell.pinned)
    }

    pub fn document_path_for(&self, label: &str) -> Option<PathBuf> {
        let inner = self.inner.lock().ok()?;
        inner.sessions.get(label)?.document_path.clone()
    }

    pub fn document_dir_for(&self, label: &str) -> Option<PathBuf> {
        self.document_path_for(label)
            .and_then(|p| p.parent().map(Path::to_path_buf))
    }

    pub fn shell_state_for(&self, label: &str) -> Option<ShellStateDto> {
        let inner = self.inner.lock().ok()?;
        inner.sessions.get(label).map(|s| s.shell.clone())
    }

    pub fn visible_labels(&self) -> Vec<String> {
        let inner = self.inner.lock().expect("window registry lock");
        let mut out: Vec<String> = inner
            .sessions
            .iter()
            .filter(|(_, s)| s.life == Life::Visible)
            .map(|(k, _)| k.clone())
            .collect();
        out.sort();
        out
    }

    pub fn handle_bridge_message(
        &self,
        caller_label: &str,
        raw_message: &Value,
    ) -> Result<Value, String> {
        if raw_message.get("type").and_then(Value::as_str) == Some("saveDocument") {
            let target_doc_id = raw_message
                .get("payload")
                .and_then(|p| p.get("documentId"))
                .and_then(Value::as_str);
            let inner = self.inner.lock().map_err(|_| "registry poisoned".to_string())?;
            if let Some(sess) = inner.sessions.get(caller_label) {
                if let (Some(active), Some(req_doc)) =
                    (sess.shell.document_id.as_deref(), target_doc_id)
                {
                    if active != req_doc {
                        return Err("documentId does not belong to invoking window".to_string());
                    }
                }
            }
        }

        let reply = {
            let mut svc = self.services.lock().map_err(|_| "services poisoned".to_string())?;
            svc.dispatch_message(raw_message)?
        };

        if raw_message.get("type").and_then(Value::as_str) == Some("saveDocument")
            && reply.pointer("/payload/status").and_then(Value::as_str) == Some("saved")
        {
            if let Some(doc_id) = reply.pointer("/payload/documentId").and_then(Value::as_str) {
                let refreshed = {
                    let svc = self.services.lock().ok();
                    svc.and_then(|s| s.documents.load_document(doc_id).ok())
                };
                if let Some(loaded) = refreshed {
                    if let Ok(mut inner) = self.inner.lock() {
                        if let Some(sess) = inner.sessions.get_mut(caller_label) {
                            if let Some(text) = loaded.get("text").and_then(Value::as_str) {
                                sess.shell.markdown = text.to_string();
                            }
                            if let Ok(fp) =
                                serde_json::from_value::<Fingerprint>(loaded["fingerprint"].clone())
                            {
                                sess.shell.fingerprint = Some(fp);
                            }
                            sess.revision += 1;
                            sess.seq += 1;
                            sess.shell.revision = Some(sess.revision);
                            sess.shell.seq = Some(sess.seq);
                            sess.save_copy_staging.invalidate_for_revision(sess.revision);
                        }
                    }
                }
            }
        }
        Ok(reply)
    }

    pub fn apply_diagram_patch(
        &self,
        caller_label: &str,
        document_id: &str,
        expected_fingerprint: Fingerprint,
        patch: &Value,
    ) -> Result<SaveResult, String> {
        {
            let inner = self.inner.lock().map_err(|_| "registry poisoned".to_string())?;
            if let Some(sess) = inner.sessions.get(caller_label) {
                if let Some(active) = sess.shell.document_id.as_deref() {
                    if active != document_id {
                        return Ok(SaveResult {
                            document_id: document_id.to_string(),
                            status: SaveStatus::Rejected,
                            fingerprint: None,
                            message: Some("documentId does not belong to invoking window".to_string()),
                        });
                    }
                }
            }
        }

        let (res, reloaded_text) = {
            let svc = self.services.lock().map_err(|_| "services poisoned".to_string())?;
            let res = svc
                .documents
                .apply_diagram_patch(document_id, expected_fingerprint, patch)?;
            let text = if res.status == SaveStatus::Saved {
                svc.documents
                    .load_document(document_id)
                    .ok()
                    .and_then(|v| v.get("text").and_then(Value::as_str).map(ToOwned::to_owned))
            } else {
                None
            };
            (res, text)
        };

        if res.status == SaveStatus::Saved {
            if let Ok(mut inner) = self.inner.lock() {
                if let Some(sess) = inner.sessions.get_mut(caller_label) {
                    if sess.shell.document_id.as_deref() == Some(document_id) {
                        if let Some(fp) = res.fingerprint {
                            sess.shell.fingerprint = Some(fp);
                        }
                        if let Some(text) = reloaded_text {
                            sess.shell.markdown = text;
                        }
                        sess.revision += 1;
                        sess.seq += 1;
                        sess.shell.revision = Some(sess.revision);
                        sess.shell.seq = Some(sess.seq);
                        sess.save_copy_staging.invalidate_for_revision(sess.revision);
                    }
                }
            }
        }
        Ok(res)
    }

    #[cfg(test)]
    pub fn last_opened_event(&self, label: &str) -> Option<DocumentOpened> {
        let inner = self.inner.lock().ok()?;
        inner
            .sessions
            .get(label)?
            .last_opened_bridge_event
            .as_ref()
            .and_then(|v| serde_json::from_value(v["payload"].clone()).ok())
    }

    pub(crate) fn finish_transfer(&self, token: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.transfers.remove(token);
        }
    }

    pub(crate) fn cache_and_return_err<T: serde::Serialize>(
        &self,
        caller_label: &str,
        id: String,
        fp: String,
        code: ShellErrorCode,
        retryable: bool,
    ) -> ShellReply<T> {
        let reply = ShellReply::err(&id, code, retryable);
        if let Ok(mut inner) = self.inner.lock() {
            if let Some(sess) = inner.sessions.get_mut(caller_label) {
                store_cached(sess, id, fp, &reply);
            }
        }
        reply
    }
}

pub(crate) fn check_cached<T: serde::de::DeserializeOwned>(
    sess: &WindowSession,
    id: &str,
    fp: &str,
) -> Option<ShellReply<T>> {
    match sess.requests.lookup(id, fp) {
        CacheLookup::Miss => None,
        CacheLookup::Mismatch => Some(ShellReply::err(id, ShellErrorCode::Invalid, false)),
        CacheLookup::Hit(val) => {
            if val.get("ok").and_then(Value::as_bool) == Some(true) {
                let inner: T = serde_json::from_value(val["value"].clone()).ok()?;
                Some(ShellReply::ok(id.to_string(), inner))
            } else {
                let code: ShellErrorCode = serde_json::from_value(val["code"].clone()).ok()?;
                let retryable = val.get("retryable").and_then(Value::as_bool).unwrap_or(false);
                Some(ShellReply::err(id, code, retryable))
            }
        }
    }
}

pub(crate) fn store_cached<T: serde::Serialize>(
    sess: &mut WindowSession,
    id: String,
    fp: String,
    reply: &ShellReply<T>,
) {
    if let Ok(val) = serde_json::to_value(reply) {
        sess.requests.store(id, fp, val);
    }
}
