#![forbid(unsafe_code)]
#![deny(missing_debug_implementations)]

//! Windows Explorer adapter seams for FastMD.

pub mod adapter;
pub mod coordinates;
pub mod filter;
pub mod frontmost;
pub mod preview;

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
pub use preview::{PreviewLoopError, WindowsPreviewLoop};
