use std::path::PathBuf;

use crate::filter::{CandidateSource, LinuxMarkdownFilter, SelectionRejection};
use crate::frontmost::{
    FrontmostAppSnapshot, FrontmostNautilusSurface, FrontmostSurfaceRejection,
    NautilusFrontmostApiStack, api_stack_for_display_server, resolve_frontmost_surface,
};
use crate::target::{SessionContext, supported_surface_label};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrontmostGate {
    pub session: SessionContext,
    pub frontmost_app: FrontmostAppSnapshot,
    pub detected_surface: Option<FrontmostNautilusSurface>,
    pub rejection: Option<FrontmostSurfaceRejection>,
    pub api_stack: &'static NautilusFrontmostApiStack,
    pub is_open: bool,
}

#[derive(Debug, Clone, Default)]
pub struct NautilusPlatformAdapter {
    filter: LinuxMarkdownFilter,
}

impl NautilusPlatformAdapter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn supported_surface(&self) -> &'static str {
        supported_surface_label()
    }

    pub fn evaluate_frontmost_gate(
        &self,
        session: SessionContext,
        frontmost_app: FrontmostAppSnapshot,
    ) -> FrontmostGate {
        let api_stack = api_stack_for_display_server(session.display_server);
        if !session.is_supported_surface() {
            return FrontmostGate {
                session,
                frontmost_app,
                detected_surface: None,
                rejection: None,
                api_stack,
                is_open: false,
            };
        }
        match resolve_frontmost_surface(session.display_server, &frontmost_app) {
            Ok(surface) => FrontmostGate {
                session,
                frontmost_app,
                detected_surface: Some(surface),
                rejection: None,
                api_stack,
                is_open: true,
            },
            Err(rejection) => FrontmostGate {
                session,
                frontmost_app,
                detected_surface: None,
                rejection: Some(rejection),
                api_stack,
                is_open: false,
            },
        }
    }

    pub fn accept_local_markdown(&self, path: PathBuf) -> Result<PathBuf, SelectionRejection> {
        self.filter
            .accept_local_path(path, CandidateSource::NautilusExtension)
            .map(|accepted| accepted.path().to_path_buf())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::target::DisplayServerKind;

    #[test]
    fn opens_frontmost_gate_only_for_ubuntu_gnome_nautilus() {
        let adapter = NautilusPlatformAdapter::new();
        let session = SessionContext {
            distro_name: "Ubuntu".to_string(),
            distro_version: "24.04 LTS".to_string(),
            desktop: "ubuntu:GNOME".to_string(),
            display_server: DisplayServerKind::Wayland,
        };
        let gate = adapter.evaluate_frontmost_gate(
            session,
            FrontmostAppSnapshot {
                app_id: Some("org.gnome.Nautilus".to_string()),
                stable_surface_id: Some("atspi:nautilus/1".to_string()),
                ..FrontmostAppSnapshot::default()
            },
        );
        assert!(gate.is_open);
    }
}
