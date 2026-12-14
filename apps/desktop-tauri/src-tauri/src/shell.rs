use fastmd_contracts::shell_v2::{LaunchKind, ShellCapabilitiesV2, SHELL_VERSION_V2};
use fastmd_contracts::wire::Fingerprint;
use fastmd_contracts::{BackgroundMode, PREVIEW_WIDTH_TIERS_PX};
use serde::{Deserialize, Serialize};

use crate::identity::host_platform_key;

pub const SHELL_STATE_EVENT: &str = "fastmd://shell-state";
pub const HOST_CAPABILITIES_EVENT: &str = "fastmd://host-capabilities";
pub const CLOSE_REQUESTED_EVENT: &str = "fastmd://close-requested";
pub const BRIDGE_MESSAGE_EVENT: &str = "fastmd://bridge-message";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellStateDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seq: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<u64>,
    pub document_id: Option<String>,
    pub writable: bool,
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
    pub shell_version: u8,
    pub session_id: String,
    pub revision: u64,
    pub seq: u64,
    pub launch_kind: LaunchKind,
    pub capabilities: ShellCapabilitiesV2,
    pub shell_state: ShellStateDto,
    pub host_capabilities: HostCapabilitiesDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseRequestDto {
    pub reason: String,
}

impl ShellStateDto {
    pub fn empty(session_id: String, seq: u64, revision: u64) -> Self {
        Self {
            session_id: Some(session_id),
            seq: Some(seq),
            revision: Some(revision),
            document_id: None,
            writable: false,
            document_title: "FastMD".to_string(),
            markdown: String::new(),
            fingerprint: None,
            content_base_url: None,
            source_document_path: None,
            width_tiers: PREVIEW_WIDTH_TIERS_PX.to_vec(),
            selected_width_tier_index: 0,
            background_mode: BackgroundMode::White,
            pinned: false,
        }
    }
}

impl HostCapabilitiesDto {
    pub fn default_desktop(writable: bool) -> Self {
        Self {
            platform_id: host_platform_key().to_string(),
            runtime_mode: "desktop".to_string(),
            preview_window_positioning: true,
            global_shortcut_registered: false,
            close_on_blur_enabled: true,
            can_persist_preview_edits: writable,
            window_drag_supported: true,
        }
    }
}

impl BootstrapPayloadDto {
    pub fn from_parts(
        session_id: String,
        revision: u64,
        seq: u64,
        launch_kind: LaunchKind,
        capabilities: ShellCapabilitiesV2,
        shell_state: ShellStateDto,
        host_capabilities: HostCapabilitiesDto,
    ) -> Self {
        Self {
            shell_version: SHELL_VERSION_V2,
            session_id,
            revision,
            seq,
            launch_kind,
            capabilities,
            shell_state,
            host_capabilities,
        }
    }
}
