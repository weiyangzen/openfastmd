use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub use serde_json;

pub mod shell_v2;
pub mod wire;

pub const PREVIEW_WIDTH_TIERS_PX: [u32; 4] = [560, 960, 1_440, 1_920];
pub const PREVIEW_ASPECT_RATIO_NUM: u32 = 4;
pub const PREVIEW_ASPECT_RATIO_DEN: u32 = 3;
pub const PREVIEW_EDGE_INSET_PX: f64 = 12.0;
pub const PREVIEW_POINTER_OFFSET_PX: f64 = 18.0;
pub const PREVIEW_MIN_AVAILABLE_WIDTH_PX: f64 = 320.0;
pub const PREVIEW_MIN_AVAILABLE_HEIGHT_PX: f64 = 240.0;
pub const PAGE_FRACTION: f64 = 0.92;
pub const PAGE_OVERSHOOT_FACTOR: f64 = 0.06;
pub const PAGE_MAX_OVERSHOOT_PX: f64 = 34.0;
pub const PAGE_FIRST_SEGMENT_MS: u16 = 520;
pub const PAGE_SETTLE_SEGMENT_MS: u16 = 180;
pub const PRECISE_SCROLL_MULTIPLIER: f64 = 1.0;
pub const STEPPED_SCROLL_MULTIPLIER: f64 = 10.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PlatformId {
    MacosFinder,
    WindowsExplorer,
    UbuntuGnomeFiles,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PermissionState {
    Unknown,
    NotRequired,
    Missing,
    Promptable,
    Granted,
    Denied,
    Restricted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FrontSurfaceKind {
    FinderListView,
    ExplorerListView,
    GnomeFilesListView,
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DocumentOrigin {
    LocalFileSystem,
    RemoteUrl,
    Generated,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DocumentKind {
    File,
    Directory,
    Virtual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackgroundMode {
    White,
    Black,
}

impl BackgroundMode {
    pub fn opposite(self) -> Self {
        match self {
            Self::White => Self::Black,
            Self::Black => Self::White,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PageDirection {
    Backward,
    Forward,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PageInput {
    PageUp,
    PageDown,
}

impl PageInput {
    pub fn direction(self) -> PageDirection {
        match self {
            Self::PageDown => PageDirection::Forward,
            Self::PageUp => PageDirection::Backward,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EditingPhase {
    Inactive,
    Active,
    Saving,
}

impl EditingPhase {
    pub fn is_locked(self) -> bool {
        !matches!(self, Self::Inactive)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CloseReason {
    OutsideClick,
    AppSwitch,
    Escape,
    ForceStop,
    FrontSurfaceLost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HostErrorCode {
    PermissionDenied,
    SurfaceUnavailable,
    TriggerFailed,
    DocumentLoadFailed,
    DocumentSaveFailed,
    WindowOperationFailed,
    UnsupportedOperation,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct DocumentPath(pub String);

impl DocumentPath {
    pub fn new(path: impl Into<String>) -> Self {
        Self(path.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn file_name(&self) -> Option<&str> {
        Path::new(self.as_str()).file_name().and_then(|n| n.to_str())
    }

    pub fn extension(&self) -> Option<&str> {
        Path::new(self.as_str()).extension().and_then(|e| e.to_str())
    }

    pub fn is_absolute(&self) -> bool {
        let s = self.as_str();
        if Path::new(s).is_absolute() || s.starts_with('/') || s.starts_with("\\\\") {
            return true;
        }
        let b = s.as_bytes();
        b.len() >= 3
            && b[0].is_ascii_alphabetic()
            && b[1] == b':'
            && matches!(b[2], b'\\' | b'/')
    }

    pub fn is_markdown_file(&self) -> bool {
        matches!(self.extension(), Some(ext) if ext.eq_ignore_ascii_case("md"))
    }
}

impl From<&str> for DocumentPath {
    fn from(value: &str) -> Self {
        Self::new(value)
    }
}

impl From<String> for DocumentPath {
    fn from(value: String) -> Self {
        Self::new(value)
    }
}

impl From<DocumentPath> for String {
    fn from(value: DocumentPath) -> Self {
        value.0
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScreenPoint {
    pub x: f64,
    pub y: f64,
}

impl ScreenPoint {
    pub fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScreenRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl ScreenRect {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self { x, y, width, height }
    }

    pub fn min_x(&self) -> f64 {
        self.x
    }

    pub fn min_y(&self) -> f64 {
        self.y
    }

    pub fn max_x(&self) -> f64 {
        self.x + self.width
    }

    pub fn max_y(&self) -> f64 {
        self.y + self.height
    }

    pub fn has_positive_area(&self) -> bool {
        self.width > 0.0 && self.height > 0.0
    }

    pub fn contains(&self, point: &ScreenPoint) -> bool {
        point.x >= self.min_x()
            && point.x <= self.max_x()
            && point.y >= self.min_y()
            && point.y <= self.max_y()
    }

    pub fn contains_rect(&self, other: &ScreenRect) -> bool {
        other.min_x() >= self.min_x()
            && other.max_x() <= self.max_x()
            && other.min_y() >= self.min_y()
            && other.max_y() <= self.max_y()
    }

    pub fn distance_squared_to_point(&self, point: &ScreenPoint) -> f64 {
        let dx = if point.x < self.min_x() {
            self.min_x() - point.x
        } else if point.x > self.max_x() {
            point.x - self.max_x()
        } else {
            0.0
        };
        let dy = if point.y < self.min_y() {
            self.min_y() - point.y
        } else if point.y > self.max_y() {
            point.y - self.max_y()
        } else {
            0.0
        };
        dx * dx + dy * dy
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HintChipContract {
    pub width_label: String,
    pub background_label: String,
    pub paging_label: String,
    pub background_icon: String,
    pub paging_icon: String,
}

pub fn shared_hint_chip_contract(selected_width_tier_index: usize) -> HintChipContract {
    let total = PREVIEW_WIDTH_TIERS_PX.len();
    let clamped = selected_width_tier_index.min(total.saturating_sub(1));
    HintChipContract {
        width_label: format!("← {}/{total} →", clamped + 1),
        background_label: "Tab".to_string(),
        paging_label: String::new(),
        background_icon: "◐".to_string(),
        paging_icon: String::new(),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MonitorMetadata {
    pub id: String,
    pub name: Option<String>,
    pub frame: ScreenRect,
    pub visible_frame: ScreenRect,
    pub scale_factor: f64,
    pub is_primary: bool,
}

impl MonitorMetadata {
    pub fn contains_point_in_visible_frame(&self, point: &ScreenPoint) -> bool {
        self.visible_frame.contains(point)
    }

    pub fn distance_squared_to_visible_frame(&self, point: &ScreenPoint) -> f64 {
        self.visible_frame.distance_squared_to_point(point)
    }

    pub fn has_positive_frame_area(&self) -> bool {
        self.frame.has_positive_area() && self.visible_frame.has_positive_area()
    }

    pub fn visible_frame_within_frame(&self) -> bool {
        self.frame.contains_rect(&self.visible_frame)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedDocument {
    pub path: DocumentPath,
    pub display_name: String,
    pub origin: DocumentOrigin,
    pub kind: DocumentKind,
}

impl ResolvedDocument {
    pub fn new(
        path: impl Into<DocumentPath>,
        display_name: impl Into<String>,
        origin: DocumentOrigin,
        kind: DocumentKind,
    ) -> Self {
        Self {
            path: path.into(),
            display_name: display_name.into(),
            origin,
            kind,
        }
    }

    pub fn is_local_markdown_file(&self) -> bool {
        self.origin == DocumentOrigin::LocalFileSystem
            && self.kind == DocumentKind::File
            && self.path.is_absolute()
            && self.path.is_markdown_file()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoadedDocument {
    pub document: ResolvedDocument,
    pub encoding: String,
    pub markdown: String,
}

impl LoadedDocument {
    pub fn line_count(&self) -> usize {
        self.markdown.lines().count()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrontSurfaceIdentity {
    pub native_window_id: String,
    pub owner_process_id: Option<u32>,
}

impl FrontSurfaceIdentity {
    pub fn new(native_window_id: impl Into<String>) -> Self {
        Self {
            native_window_id: native_window_id.into(),
            owner_process_id: None,
        }
    }

    pub fn with_process_id(mut self, owner_process_id: u32) -> Self {
        self.owner_process_id = Some(owner_process_id);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct FocusedTextInputState {
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub role_name: Option<String>,
    #[serde(default)]
    pub element_name: Option<String>,
}

impl FocusedTextInputState {
    pub fn is_active(&self) -> bool {
        self.active
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrontSurface {
    pub platform_id: PlatformId,
    pub surface_kind: FrontSurfaceKind,
    pub app_identifier: String,
    pub window_title: Option<String>,
    pub directory: Option<DocumentPath>,
    pub stable_identity: Option<FrontSurfaceIdentity>,
    pub expected_host: bool,
    #[serde(default)]
    pub focused_text_input: FocusedTextInputState,
}

impl FrontSurface {
    pub fn is_expected_host(&self) -> bool {
        self.expected_host
    }

    pub fn stable_identity(&self) -> Option<&FrontSurfaceIdentity> {
        self.stable_identity.as_ref()
    }

    pub fn has_stable_identity(&self) -> bool {
        self.stable_identity.is_some()
    }

    pub fn has_focused_text_input(&self) -> bool {
        self.focused_text_input.is_active()
    }

    pub fn blocks_space_trigger(&self) -> bool {
        self.is_expected_host() && self.has_focused_text_input()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HostCapabilities {
    pub supports_front_surface_detection: bool,
    pub supports_preview_trigger: bool,
    pub supports_preview_window: bool,
    pub supports_inline_editing: bool,
    pub supports_multi_monitor_placement: bool,
    pub supports_background_toggle: bool,
    pub supports_paging: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewWindowRequest {
    pub document: ResolvedDocument,
    pub title: String,
    pub anchor: ScreenPoint,
    pub frame: ScreenRect,
    pub selected_width_tier_index: usize,
    pub requested_width_px: u32,
    pub background_mode: BackgroundMode,
    pub interaction_hot: bool,
    pub monitor_id: Option<String>,
    #[serde(default)]
    pub warmed_document: Option<LoadedDocument>,
}

impl PreviewWindowRequest {
    pub fn is_prewarmed(&self) -> bool {
        self.warmed_document.is_some()
    }

    pub fn warmed_markdown_line_count(&self) -> Option<usize> {
        self.warmed_document
            .as_ref()
            .map(LoadedDocument::line_count)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewVisibilityState {
    pub visible: bool,
    pub last_request: Option<PreviewWindowRequest>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PagingMotion {
    pub direction: PageDirection,
    pub page_fraction: f64,
    pub overshoot_factor: f64,
    pub max_overshoot_px: f64,
    pub first_segment_ms: u16,
    pub settle_segment_ms: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PagingState {
    pub last_scroll_delta_y: Option<f64>,
    pub last_motion: Option<PagingMotion>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditingState {
    pub phase: EditingPhase,
    pub target_start_line: Option<u32>,
    pub target_end_line: Option<u32>,
    pub draft_markdown: Option<String>,
    pub draft_source: Option<String>,
}

impl EditingState {
    pub fn target_line_range(&self) -> Option<std::ops::Range<u32>> {
        match (self.target_start_line, self.target_end_line) {
            (Some(start), Some(end)) if end > start => Some(start..end),
            _ => None,
        }
    }

    pub fn has_target_range(&self) -> bool {
        self.target_line_range().is_some()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RuntimeDiagnosticLevel {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RuntimeDiagnosticCategory {
    FrontmostGating,
    SelectionResolution,
    MonitorSelection,
    PreviewPlacement,
    EditLifecycle,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RuntimeDiagnostic {
    pub platform: PlatformId,
    pub level: RuntimeDiagnosticLevel,
    pub category: RuntimeDiagnosticCategory,
    pub at_ms: Option<u64>,
    pub summary: String,
    pub details: BTreeMap<String, String>,
}

impl RuntimeDiagnostic {
    pub fn new(
        platform: PlatformId,
        level: RuntimeDiagnosticLevel,
        category: RuntimeDiagnosticCategory,
        summary: impl Into<String>,
    ) -> Self {
        Self {
            platform,
            level,
            category,
            at_ms: None,
            summary: summary.into(),
            details: BTreeMap::new(),
        }
    }

    pub fn at_ms(mut self, at_ms: u64) -> Self {
        self.at_ms = Some(at_ms);
        self
    }

    pub fn with_detail(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.details.insert(key.into(), value.into());
        self
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewState {
    pub current_document: Option<ResolvedDocument>,
    pub visibility: PreviewVisibilityState,
    pub paging: PagingState,
    pub editing: EditingState,
    pub last_close_reason: Option<CloseReason>,
    pub selected_width_tier_index: usize,
    pub background_mode: BackgroundMode,
    pub interaction_hot: bool,
}

impl Default for PreviewState {
    fn default() -> Self {
        Self {
            current_document: None,
            visibility: PreviewVisibilityState {
                visible: false,
                last_request: None,
            },
            paging: PagingState {
                last_scroll_delta_y: None,
                last_motion: None,
            },
            editing: EditingState {
                phase: EditingPhase::Inactive,
                target_start_line: None,
                target_end_line: None,
                draft_markdown: None,
                draft_source: None,
            },
            last_close_reason: None,
            selected_width_tier_index: 0,
            background_mode: BackgroundMode::White,
            interaction_hot: false,
        }
    }
}

impl PreviewState {
    pub fn hint_chip_contract(&self) -> HintChipContract {
        shared_hint_chip_contract(self.selected_width_tier_index)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum AppCommand {
    OpenPreview {
        front_surface: FrontSurface,
        document: ResolvedDocument,
        anchor: ScreenPoint,
        monitor: Option<MonitorMetadata>,
        #[serde(default)]
        warmed_document: Option<LoadedDocument>,
    },
    ClosePreview {
        reason: CloseReason,
    },
    SetInteractionHot {
        hot: bool,
    },
    AdjustWidthTier {
        delta: i8,
        monitor: Option<MonitorMetadata>,
    },
    ToggleBackgroundMode,
    ScrollPreview {
        raw_delta_y: f64,
        precise: bool,
    },
    PagePreview {
        input: PageInput,
    },
    OutsideClick,
    FrontSurfaceChanged {
        front_surface: FrontSurface,
    },
    Escape,
    RequestEdit {
        target_line: u32,
    },
    SaveEdit {
        replacement_markdown: String,
        replacement_source: String,
    },
    CompleteSave {
        success: bool,
        persisted_markdown: Option<String>,
        message: Option<String>,
    },
    CancelEdit,
    ReportRuntimeDiagnostics {
        diagnostics: Vec<RuntimeDiagnostic>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum AppEvent {
    PreviewWindowRequested {
        request: PreviewWindowRequest,
    },
    PreviewWindowHidden {
        reason: CloseReason,
    },
    WidthTierChanged {
        selected_width_tier_index: usize,
        requested_width_px: u32,
    },
    BackgroundModeChanged {
        background_mode: BackgroundMode,
    },
    ScrollApplied {
        delta_y: f64,
    },
    PageMotionRequested {
        motion: PagingMotion,
    },
    EditSessionChanged {
        editing: EditingState,
    },
    MarkdownSaveRequested {
        document: ResolvedDocument,
        replacement_markdown: String,
    },
    RuntimeDiagnosticsReported {
        diagnostics: Vec<RuntimeDiagnostic>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostError {
    pub code: HostErrorCode,
    pub message: String,
    pub platform: PlatformId,
    pub recoverable: bool,
    pub context: BTreeMap<String, String>,
}

impl HostError {
    pub fn new(
        code: HostErrorCode,
        message: impl Into<String>,
        platform: PlatformId,
        recoverable: bool,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            platform,
            recoverable,
            context: BTreeMap::new(),
        }
    }

    pub fn with_context(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.context.insert(key.into(), value.into());
        self
    }
}

impl fmt::Display for HostError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for HostError {}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn resolved_document_accepts_only_absolute_local_markdown_files() {
        let valid = ResolvedDocument::new(
            "/srv/notes/note.md",
            "note.md",
            DocumentOrigin::LocalFileSystem,
            DocumentKind::File,
        );
        assert!(valid.is_local_markdown_file());

        let win_valid = ResolvedDocument::new(
            r"C:\notes\note.md",
            "note.md",
            DocumentOrigin::LocalFileSystem,
            DocumentKind::File,
        );
        assert!(win_valid.is_local_markdown_file());

        let dir = ResolvedDocument::new(
            "/srv/notes/docs.md",
            "docs.md",
            DocumentOrigin::LocalFileSystem,
            DocumentKind::Directory,
        );
        assert!(!dir.is_local_markdown_file());

        let relative = ResolvedDocument::new(
            "note.md",
            "note.md",
            DocumentOrigin::LocalFileSystem,
            DocumentKind::File,
        );
        assert!(!relative.is_local_markdown_file());
    }

    #[test]
    fn monitor_metadata_uses_visible_frame_work_area() {
        let monitor = MonitorMetadata {
            id: "display-main".to_string(),
            name: Some("Main".to_string()),
            frame: ScreenRect::new(0.0, 0.0, 3024.0, 1964.0),
            visible_frame: ScreenRect::new(0.0, 25.0, 3024.0, 1910.0),
            scale_factor: 2.0,
            is_primary: true,
        };
        assert!(monitor.contains_point_in_visible_frame(&ScreenPoint::new(120.0, 120.0)));
        assert!(!monitor.contains_point_in_visible_frame(&ScreenPoint::new(120.0, 10.0)));
        assert!(monitor.has_positive_frame_area());
        assert!(monitor.visible_frame_within_frame());
    }

    #[test]
    fn wire_validator_enforces_contract_rules() {
        assert!(wire::validate_wire_value(
            "sourcePatch",
            &json!({"fenceIndex": 0, "source": {"startLine": 2, "endLine": 4, "lines": ["a"]}})
        )
        .is_ok());
        assert!(wire::validate_wire_value("sourcePatch", &json!({"fenceIndex": 0})).is_err());
        assert!(wire::validate_wire_value(
            "fingerprint",
            &json!({"mtimeMs": 1000, "byteSize": 1.5})
        )
        .is_err());
        assert!(wire::validate_wire_value(
            "documentEdit",
            &json!({"startLine": 5, "endLine": 3, "lines": []})
        )
        .is_err());
        assert!(wire::validate_wire_value(
            "saveResult",
            &json!({"documentId": "d", "status": "saved"})
        )
        .is_err());
        assert!(wire::validate_wire_value(
            "documentOpened",
            &json!({"documentId": "d", "displayName": "a.md", "redactedPath": "/tmp/a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "space"})
        )
        .is_err());
        assert!(wire::validate_wire_value(
            "documentOpened",
            &json!({"documentId": "d", "displayName": "a.md", "redactedPath": "~/a.md", "openedAt": "2026-12-05T10:00:00Z", "via": "space"})
        )
        .is_ok());
        assert!(wire::validate_wire_value(
            "appDataRequest",
            &json!({"op": "get", "key": "../secrets"})
        )
        .is_err());
        assert!(wire::validate_wire_value("appDataRequest", &json!({"op": "clear"})).is_ok());
        assert!(wire::validate_wire_value(
            "bridgeMessage",
            &json!({"v": 2, "id": "1", "kind": "request", "type": "loadDocument", "payload": {}})
        )
        .is_err());
    }
}
