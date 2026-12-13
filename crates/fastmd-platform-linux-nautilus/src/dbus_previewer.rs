use std::fmt;
use std::path::{Path, PathBuf};

use fastmd_platform::{is_accepted_local_markdown_path, normalize_entry_path};

pub const NAUTILUS_PREVIEWER_BUS_NAME: &str = "org.gnome.NautilusPreviewer";
pub const NAUTILUS_PREVIEWER_OBJECT_PATH: &str = "/org/gnome/NautilusPreviewer";
pub const NAUTILUS_PREVIEWER_INTERFACE: &str = "org.gnome.NautilusPreviewer";
pub const NAUTILUS_PREVIEWER2_BUS_NAME: &str = "org.gnome.NautilusPreviewer2";
pub const NAUTILUS_PREVIEWER2_OBJECT_PATH: &str = "/org/gnome/NautilusPreviewer2";
pub const NAUTILUS_PREVIEWER2_INTERFACE: &str = "org.gnome.NautilusPreviewer2";
pub const SYSTEM_PREVIEWER_BINARY: &str = "/usr/libexec/sushi-start";
pub const USER_DBUS_SERVICE_REL_PATH: &str =
    ".local/share/dbus-1/services/org.gnome.NautilusPreviewer.service";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DbusPreviewMethod {
    ShowFile {
        uri: String,
        xid: i32,
        close_if_already_shown: bool,
    },
    ShowFiles {
        uris: Vec<String>,
        close_if_already_shown: bool,
    },
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ForwardReason {
    TriggerDisabledByPeerEdition,
    OpenWithFallbackOnly,
    EmptyUriSelection,
    MultipleItemsSelected,
    RemoteOrNonFileUri,
    NonMarkdownFile,
    MissingOrDirectoryTarget,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreviewRouteDecision {
    Preview(PathBuf),
    Forward {
        uris: Vec<String>,
        reason: ForwardReason,
    },
    Close,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForwardError {
    pub detail: String,
}

impl fmt::Display for ForwardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "system previewer forward failed: {}", self.detail)
    }
}

impl std::error::Error for ForwardError {}

pub trait SystemPreviewerForwarder {
    fn forward_uris(&mut self, uris: &[String], reason: ForwardReason) -> Result<(), ForwardError>;
}

#[derive(Debug, Clone, Default)]
pub struct SystemPreviewerProcessForwarder {
    pub system_binary: String,
}

impl SystemPreviewerProcessForwarder {
    pub fn new() -> Self {
        Self {
            system_binary: SYSTEM_PREVIEWER_BINARY.to_string(),
        }
    }
}

impl SystemPreviewerForwarder for SystemPreviewerProcessForwarder {
    fn forward_uris(&mut self, uris: &[String], _reason: ForwardReason) -> Result<(), ForwardError> {
        if uris.is_empty() {
            return Ok(());
        }
        #[cfg(target_os = "linux")]
        {
            if Path::new(&self.system_binary).is_file() {
                std::process::Command::new(&self.system_binary)
                    .args(uris)
                    .spawn()
                    .map(|_| ())
                    .map_err(|err| ForwardError {
                        detail: format!("failed spawning {}: {err}", self.system_binary),
                    })?;
                return Ok(());
            }
            if uris.len() == 1 {
                std::process::Command::new("gio")
                    .arg("open")
                    .arg(&uris[0])
                    .spawn()
                    .map(|_| ())
                    .map_err(|err| ForwardError {
                        detail: format!("failed spawning gio open: {err}"),
                    })?;
                return Ok(());
            }
            Err(ForwardError {
                detail: format!(
                    "system previewer binary {} not found and multi-URI fallback is unavailable",
                    self.system_binary
                ),
            })
        }
        #[cfg(not(target_os = "linux"))]
        {
            Err(ForwardError {
                detail: format!(
                    "GNOME Files system previewer forwarding ({}) is only supported on Linux",
                    self.system_binary
                ),
            })
        }
    }
}

#[derive(Debug, Clone)]
pub struct NautilusPreviewerRouter {
    pub trigger_installed: bool,
    pub open_with_only: bool,
    pub verify_disk_target: bool,
    active_preview_path: Option<PathBuf>,
}

impl NautilusPreviewerRouter {
    pub fn new(trigger_installed: bool, open_with_only: bool, verify_disk_target: bool) -> Self {
        Self {
            trigger_installed,
            open_with_only,
            verify_disk_target,
            active_preview_path: None,
        }
    }

    pub fn active_preview_path(&self) -> Option<&Path> {
        self.active_preview_path.as_deref()
    }

    pub fn route(&mut self, call: DbusPreviewMethod) -> PreviewRouteDecision {
        match call {
            DbusPreviewMethod::Close => {
                self.active_preview_path = None;
                PreviewRouteDecision::Close
            }
            DbusPreviewMethod::ShowFile {
                uri,
                close_if_already_shown,
                ..
            } => self.route_uris(vec![uri], close_if_already_shown),
            DbusPreviewMethod::ShowFiles {
                uris,
                close_if_already_shown,
            } => self.route_uris(uris, close_if_already_shown),
        }
    }

    pub fn route_uris(
        &mut self,
        uris: Vec<String>,
        close_if_already_shown: bool,
    ) -> PreviewRouteDecision {
        if !self.trigger_installed {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::TriggerDisabledByPeerEdition,
            };
        }
        if self.open_with_only {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::OpenWithFallbackOnly,
            };
        }
        if uris.is_empty() {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::EmptyUriSelection,
            };
        }
        if uris.len() != 1 {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::MultipleItemsSelected,
            };
        }

        let raw_uri = uris[0].trim();
        if raw_uri.ends_with('/') {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::MissingOrDirectoryTarget,
            };
        }
        if !raw_uri.starts_with("file://") {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::RemoteOrNonFileUri,
            };
        }

        let Some(local_path) = normalize_entry_path(raw_uri) else {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::RemoteOrNonFileUri,
            };
        };

        if !local_path.is_absolute() {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::RemoteOrNonFileUri,
            };
        }

        if !has_md_extension(&local_path) {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::NonMarkdownFile,
            };
        }

        if self.verify_disk_target && !is_accepted_local_markdown_path(&local_path) {
            return PreviewRouteDecision::Forward {
                uris,
                reason: ForwardReason::MissingOrDirectoryTarget,
            };
        }

        if close_if_already_shown
            && self
                .active_preview_path
                .as_ref()
                .is_some_and(|cur| cur == &local_path)
        {
            self.active_preview_path = None;
            return PreviewRouteDecision::Close;
        }

        self.active_preview_path = Some(local_path.clone());
        PreviewRouteDecision::Preview(local_path)
    }

    pub fn clear_active_preview(&mut self) {
        self.active_preview_path = None;
    }
}

pub fn has_md_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}

pub fn render_user_dbus_service(exec_command: &str) -> String {
    format!(
        "[D-BUS Service]\nName={NAUTILUS_PREVIEWER_BUS_NAME}\nExec={exec_command} --dbus-previewer\n"
    )
}
