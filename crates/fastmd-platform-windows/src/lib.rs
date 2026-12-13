#![cfg_attr(not(target_os = "windows"), forbid(unsafe_code))]
#![deny(missing_debug_implementations)]

//! Windows 11 Explorer `TriggerSource`, atomic selection cache, and `WH_KEYBOARD_LL` adapter.

pub mod adapter;
pub mod coordinates;
pub mod filter;
pub mod frontmost;
pub mod hook_policy;
pub mod preview;
pub mod probe;
pub mod selection_cache;
pub mod trigger_source;
#[cfg(target_os = "windows")]
pub mod win32_trigger;

pub use adapter::{AdapterError, ExplorerAdapter, FrontmostSurfaceProbe, HostApi, HostCallState};
pub use coordinates::{
    CoordinateProbeError, WINDOWS_COORDINATE_API_STACK, WindowsCoordinateApi,
    WindowsCoordinateApiStack, WindowsCoordinateTranslation, WindowsMonitorLayoutSnapshot,
    classify_monitor_layout, parse_monitor_layout_snapshot,
};
pub use filter::{
    AcceptedMarkdownPath, CandidateSource, SelectionCandidate, SelectionRejection,
    WindowsMarkdownFilter,
};
#[cfg(target_os = "windows")]
pub use frontmost::probe_frontmost_window_snapshot;
pub use frontmost::{
    EXPLORER_WINDOW_CLASSES, FrontmostProbeError, FrontmostSurfaceRejection,
    FrontmostWindowSnapshot, WINDOWS_FRONTMOST_API_STACK, WindowsFrontmostApi,
    WindowsFrontmostApiStack, parse_frontmost_window_snapshot, resolve_frontmost_surface,
};
pub use hook_policy::{
    HookEventProcessor, HookKeyEvent, HookKeyKind, HookKeyOutcome, KeyTransition, MOD_ALT,
    MOD_CONTROL, MOD_SHIFT, MOD_WIN, modifier_bit_from_name,
};
pub use preview::{PreviewLoopError, WindowsPreviewLoop};
pub use probe::evaluate_windows_trigger_scenarios;
pub use selection_cache::{
    CachedSelectionItem, ExplorerSelectionCache, ExplorerSelectionSnapshot, HookSignal,
    HookSpaceDecision,
};
pub use trigger_source::WindowsTriggerSource;
