#![forbid(unsafe_code)]

//! Ubuntu 24.04 GNOME Files / Nautilus adapter seams and TriggerSource for FastMD.

pub mod adapter;
pub mod backends;
pub mod dbus_previewer;
pub mod error;
pub mod filter;
pub mod frontmost;
pub mod geometry;
#[cfg(test)]
pub mod probe;
pub mod target;
pub mod trigger;

pub use adapter::{FrontmostGate, NautilusPlatformAdapter};
pub use dbus_previewer::{
    DbusPreviewMethod, ForwardError, ForwardReason, NautilusPreviewerRouter,
    PreviewRouteDecision, SystemPreviewerForwarder, SystemPreviewerProcessForwarder,
    NAUTILUS_PREVIEWER2_BUS_NAME, NAUTILUS_PREVIEWER2_INTERFACE,
    NAUTILUS_PREVIEWER2_OBJECT_PATH, NAUTILUS_PREVIEWER_BUS_NAME, NAUTILUS_PREVIEWER_INTERFACE,
    NAUTILUS_PREVIEWER_OBJECT_PATH, SYSTEM_PREVIEWER_BINARY, USER_DBUS_SERVICE_REL_PATH,
    render_user_dbus_service,
};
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
pub use trigger::{LinuxTriggerMode, NautilusTriggerSource, PreviewDispatchOutcome};
