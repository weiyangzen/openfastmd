#![forbid(unsafe_code)]

//! Ubuntu 24.04 GNOME Files / Nautilus adapter seams for FastMD.

pub mod adapter;
pub mod backends;
pub mod error;
pub mod filter;
pub mod frontmost;
pub mod geometry;
pub mod target;

pub use adapter::{FrontmostGate, NautilusPlatformAdapter};
pub use error::AdapterError;
pub use filter::{
    AcceptedMarkdownPath, CandidateSource, LinuxMarkdownFilter, SelectionCandidate,
    SelectionRejection,
};
pub use frontmost::{
    FrontmostAppSnapshot, FrontmostNautilusSurface, FrontmostSurfaceRejection, NautilusFrontmostApi,
    NautilusFrontmostApiStack, NautilusSurfaceIdentity, WAYLAND_FRONTMOST_API_STACK,
    X11_FRONTMOST_API_STACK, api_stack_for_display_server, resolve_frontmost_surface,
};
pub use geometry::{Monitor, MonitorLayout, ScreenPoint, ScreenRect};
pub use target::{
    DisplayServerKind, SessionContext, TARGET_DESKTOP, TARGET_DISTRO_NAME,
    TARGET_DISTRO_VERSION_PREFIX, TARGET_FILE_MANAGER, supported_surface_label,
};
