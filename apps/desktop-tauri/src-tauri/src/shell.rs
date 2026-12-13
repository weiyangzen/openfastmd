use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fastmd_contracts::wire::{DocumentOpened, Fingerprint, OpenVia, SaveResult};
use fastmd_contracts::{BackgroundMode, PREVIEW_WIDTH_TIERS_PX};
use fastmd_render::clamped_width_tier_index;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bridge::{build_document_opened_bridge_event, HostBridgeBackend};
use crate::identity::host_platform_key;

pub const SHELL_STATE_EVENT: &str = "fastmd://shell-state";
pub const HOST_CAPABILITIES_EVENT: &str = "fastmd://host-capabilities";
pub const CLOSE_REQUESTED_EVENT: &str = "fastmd://close-requested";
pub const BRIDGE_MESSAGE_EVENT: &str = "fastmd://bridge-message";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellStateDto {
    pub document_id: Option<String>,
    pub document_title: String,
    pub markdown: String,
    pub fingerprint: Option<Fingerprint>,
    pub content_base_url: Option<String>,
    pub source_document_path: Option<String>,
    pub width_tiers: Vec<u32>,
    pub selected_width_tier_index: usize,
    pub background_mode: BackgroundMode,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostCapabilitiesDto {
    pub platform_id: String,
    pub runtime_mode: String,
    pub preview_window_positioning: bool,
    pub global_shortcut_registered: bool,
    pub close_on_blur_enabled: bool,
    pub can_persist_preview_edits: bool,
    pub window_drag_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayloadDto {
    pub shell_state: ShellStateDto,
    pub host_capabilities: HostCapabilitiesDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseRequestDto {
    pub reason: String,
}

#[derive(Debug)]
pub struct DesktopShellInner {
    pub bridge: HostBridgeBackend,
    pub shell_state: ShellStateDto,
    pub capabilities: HostCapabilitiesDto,
    pub last_opened_bridge_event: Option<Value>,
    pub editing: bool,
    pub visible: bool,
}

#[derive(Debug)]
pub struct DesktopShellState(pub Mutex<DesktopShellInner>);

impl DesktopShellState {
    pub fn new(data_dir: &Path) -> Self {
        let shell_state = ShellStateDto {
            document_id: None,
            document_title: "FastMD".to_string(),
            markdown: String::new(),
            fingerprint: None,
            content_base_url: None,
            source_document_path: None,
            width_tiers: PREVIEW_WIDTH_TIERS_PX.to_vec(),
            selected_width_tier_index: 0,
            background_mode: BackgroundMode::White,
            pinned: false,
        };
        let capabilities = HostCapabilitiesDto {
            platform_id: host_platform_key().to_string(),
            runtime_mode: "desktop".to_string(),
            preview_window_positioning: true,
            global_shortcut_registered: false,
            close_on_blur_enabled: true,
            can_persist_preview_edits: false,
            window_drag_supported: true,
        };
        Self(Mutex::new(DesktopShellInner {
            bridge: HostBridgeBackend::new(data_dir),
            shell_state,
            capabilities,
            last_opened_bridge_event: None,
            editing: false,
            visible: false,
        }))
    }

    pub fn open_document(&self, path: &Path, via: OpenVia) -> Result<BootstrapPayloadDto, String> {
        let mut inner = self.0.lock().map_err(|_| "shell state poisoned".to_string())?;
        let session = inner.bridge.open_document(path, via)?;
        let parent_dir = session.canonical_path.parent().map(PathBuf::from);
        let bridge_event = build_document_opened_bridge_event("evt-open", &session).ok();
        inner.shell_state.document_id = Some(session.document_id);
        inner.shell_state.document_title = session.display_name;
        inner.shell_state.markdown = session.text;
        inner.shell_state.fingerprint = Some(session.fingerprint);
        inner.shell_state.content_base_url =
            parent_dir.map(|p| format!("fastmd-local://{}", p.to_string_lossy()));
        inner.shell_state.source_document_path = Some(session.redacted_path);
        inner.capabilities.can_persist_preview_edits = true;
        inner.last_opened_bridge_event = bridge_event;
        inner.visible = true;
        Ok(BootstrapPayloadDto {
            shell_state: inner.shell_state.clone(),
            host_capabilities: inner.capabilities.clone(),
        })
    }

    pub fn open_recent_entry(&self, entry_id: &str) -> Result<BootstrapPayloadDto, String> {
        let path = {
            let inner = self.0.lock().map_err(|_| "shell state poisoned".to_string())?;
            inner
                .bridge
                .recent_ledger
                .resolve_host_path(entry_id)
                .map(PathBuf::from)
                .ok_or_else(|| format!("unknown recent entry: {entry_id}"))?
        };
        self.open_document(&path, OpenVia::ExplicitPath)
    }

    #[cfg(test)]
    pub fn last_opened_event(&self) -> Option<DocumentOpened> {
        let inner = self.0.lock().ok()?;
        inner
            .last_opened_bridge_event
            .as_ref()
            .and_then(|v| serde_json::from_value(v["payload"].clone()).ok())
    }

    pub fn bootstrap(&self) -> BootstrapPayloadDto {
        let inner = self.0.lock().expect("shell state");
        BootstrapPayloadDto {
            shell_state: inner.shell_state.clone(),
            host_capabilities: inner.capabilities.clone(),
        }
    }

    pub fn adjust_width_tier(&self, delta: i8) -> Option<ShellStateDto> {
        let mut inner = self.0.lock().ok()?;
        if inner.editing {
            return None;
        }
        let next = clamped_width_tier_index(
            inner.shell_state.selected_width_tier_index as isize + delta as isize,
        );
        inner.shell_state.selected_width_tier_index = next;
        Some(inner.shell_state.clone())
    }

    pub fn toggle_background_mode(&self) -> Option<ShellStateDto> {
        let mut inner = self.0.lock().ok()?;
        if inner.editing {
            return None;
        }
        inner.shell_state.background_mode = inner.shell_state.background_mode.opposite();
        Some(inner.shell_state.clone())
    }

    pub fn set_editing(&self, editing: bool) {
        if let Ok(mut inner) = self.0.lock() {
            inner.editing = editing;
        }
    }

    pub fn request_close(&self) -> bool {
        if let Ok(mut inner) = self.0.lock() {
            if inner.editing {
                return false;
            }
            inner.visible = false;
            return true;
        }
        false
    }

    pub fn apply_diagram_patch(
        &self,
        document_id: &str,
        expected_fingerprint: Fingerprint,
        patch: &Value,
    ) -> Result<SaveResult, String> {
        let mut inner = self.0.lock().map_err(|_| "shell state poisoned".to_string())?;
        let res = inner
            .bridge
            .documents
            .apply_diagram_patch(document_id, expected_fingerprint, patch)?;
        if let Some(fp) = res.fingerprint {
            if inner.shell_state.document_id.as_deref() == Some(document_id) {
                inner.shell_state.fingerprint = Some(fp);
                if let Ok(loaded) = inner.bridge.documents.load_document(document_id) {
                    if let Some(text) = loaded.get("text").and_then(Value::as_str) {
                        inner.shell_state.markdown = text.to_string();
                    }
                }
            }
        }
        Ok(res)
    }
}
