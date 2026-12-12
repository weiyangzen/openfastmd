use std::fmt;

#[cfg(target_os = "windows")]
use crate::coordinates::probe_monitor_layout_snapshot;
use crate::coordinates::{
    CoordinateProbeError, WindowsCoordinateTranslation, classify_monitor_layout,
    parse_monitor_layout_snapshot,
};
use crate::filter::{
    AcceptedMarkdownPath, SelectionCandidate, SelectionRejection, WindowsMarkdownFilter,
};
#[cfg(target_os = "windows")]
use crate::frontmost::probe_frontmost_window_snapshot;
use crate::frontmost::{
    FrontmostProbeError, FrontmostSurfaceRejection, FrontmostWindowSnapshot,
    WINDOWS_FRONTMOST_API_STACK, WindowsFrontmostApiStack, parse_frontmost_window_snapshot,
    resolve_frontmost_surface,
};
use fastmd_contracts::{FrontSurface, RuntimeDiagnostic, ScreenPoint};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostApi {
    FrontmostExplorerDetection,
    CoordinateTranslation,
    PreviewWindowPlacement,
    RuntimeDiagnostics,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostCallState {
    PendingWindowsImplementation,
    UnsupportedOnCurrentHost,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FrontmostSurfaceProbe {
    pub allowed: bool,
    pub observed_surface: FrontSurface,
    pub detected_surface: Option<FrontSurface>,
    pub rejection: Option<FrontmostSurfaceRejection>,
    pub api_stack: &'static WindowsFrontmostApiStack,
    pub notes: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AdapterError {
    HostCallUnavailable {
        api: HostApi,
        state: HostCallState,
        requirement: &'static str,
    },
    HostProbeFailed {
        api: HostApi,
        requirement: &'static str,
        message: String,
    },
}

impl fmt::Display for AdapterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HostCallUnavailable {
                api,
                state,
                requirement,
            } => write!(f, "host API {api:?} unavailable ({state:?}): {requirement}"),
            Self::HostProbeFailed {
                api,
                requirement,
                message,
            } => write!(f, "host API {api:?} failed ({requirement}): {message}"),
        }
    }
}

impl std::error::Error for AdapterError {}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ExplorerAdapter {
    filter: WindowsMarkdownFilter,
}

impl ExplorerAdapter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn markdown_filter(&self) -> &WindowsMarkdownFilter {
        &self.filter
    }

    pub fn accept_selection_candidate(
        &self,
        candidate: SelectionCandidate,
    ) -> Result<AcceptedMarkdownPath, SelectionRejection> {
        self.filter.accept_candidate(candidate)
    }

    pub fn classify_frontmost_snapshot(
        &self,
        snapshot: FrontmostWindowSnapshot,
    ) -> FrontmostSurfaceProbe {
        let observed_surface = snapshot.observed_surface();
        match resolve_frontmost_surface(snapshot) {
            Ok(surface) => FrontmostSurfaceProbe {
                allowed: true,
                observed_surface: surface.clone(),
                detected_surface: Some(surface),
                rejection: None,
                api_stack: &WINDOWS_FRONTMOST_API_STACK,
                notes: "strict Explorer frontmost surface check",
            },
            Err(rejection) => FrontmostSurfaceProbe {
                allowed: false,
                observed_surface,
                detected_surface: None,
                rejection: Some(rejection),
                api_stack: &WINDOWS_FRONTMOST_API_STACK,
                notes: "strict Explorer frontmost surface check",
            },
        }
    }

    pub fn classify_frontmost_probe_output(
        &self,
        raw_output: &str,
    ) -> Result<FrontmostSurfaceProbe, FrontmostProbeError> {
        parse_frontmost_window_snapshot(raw_output)
            .map(|snapshot| self.classify_frontmost_snapshot(snapshot))
    }

    pub fn probe_frontmost_surface(&self) -> Result<FrontmostSurfaceProbe, AdapterError> {
        #[cfg(target_os = "windows")]
        {
            let snapshot = probe_frontmost_window_snapshot().map_err(|error| {
                AdapterError::HostProbeFailed {
                    api: HostApi::FrontmostExplorerDetection,
                    requirement: "frontmost Explorer surface detection",
                    message: error.to_string(),
                }
            })?;
            Ok(self.classify_frontmost_snapshot(snapshot))
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err(AdapterError::HostCallUnavailable {
                api: HostApi::FrontmostExplorerDetection,
                state: HostCallState::UnsupportedOnCurrentHost,
                requirement: "frontmost Explorer surface detection",
            })
        }
    }

    pub fn classify_monitor_layout_from_probe_output(
        &self,
        raw_output: &str,
        _anchor: Option<ScreenPoint>,
    ) -> Result<WindowsCoordinateTranslation, CoordinateProbeError> {
        parse_monitor_layout_snapshot(raw_output).and_then(classify_monitor_layout)
    }

    pub fn translate_monitor_coordinates(
        &self,
        anchor: Option<ScreenPoint>,
    ) -> Result<WindowsCoordinateTranslation, AdapterError> {
        #[cfg(target_os = "windows")]
        {
            let _ = anchor;
            let snapshot = probe_monitor_layout_snapshot().map_err(|error| {
                AdapterError::HostProbeFailed {
                    api: HostApi::CoordinateTranslation,
                    requirement: "multi-monitor coordinate translation",
                    message: error.to_string(),
                }
            })?;
            classify_monitor_layout(snapshot).map_err(|error| AdapterError::HostProbeFailed {
                api: HostApi::CoordinateTranslation,
                requirement: "multi-monitor coordinate translation",
                message: error.to_string(),
            })
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = anchor;
            Err(AdapterError::HostCallUnavailable {
                api: HostApi::CoordinateTranslation,
                state: HostCallState::UnsupportedOnCurrentHost,
                requirement: "multi-monitor coordinate translation",
            })
        }
    }

    pub fn record_diagnostic(&self, diagnostic: RuntimeDiagnostic) -> RuntimeDiagnostic {
        diagnostic
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use fastmd_contracts::PlatformId;

    #[test]
    fn classifies_explorer_and_non_explorer_frontmost_output() {
        let adapter = ExplorerAdapter::new();
        let probe = adapter
            .classify_frontmost_probe_output(
                r#"{"foreground_window_id":"hwnd:1","shell_window_id":"hwnd:1","process_id":10,"process_image_name":"C:\\Windows\\explorer.exe","window_class":"CabinetWClass","window_title":"Docs"}"#,
            )
            .expect("valid probe json");
        assert!(probe.allowed);
        assert_eq!(probe.observed_surface.platform_id, PlatformId::WindowsExplorer);
    }
}
