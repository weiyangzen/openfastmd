use std::collections::VecDeque;
use std::path::PathBuf;

use fastmd_contracts::wire::{Fingerprint, OpenVia};
use fastmd_contracts::{
    CloseReason, DocumentKind, DocumentOrigin, FocusedTextInputState, FrontSurface,
    FrontSurfaceIdentity, FrontSurfaceKind, HostCapabilities, HostError, HostErrorCode,
    MonitorMetadata, PlatformId, PreviewWindowRequest, ResolvedDocument, ScreenPoint,
};
use fastmd_core::document_policy::{load_markdown_document, save_markdown_file_with_edit};
use fastmd_platform::{
    normalize_entry_path, try_acquire_trigger_mutex, TriggerEvent, TriggerMutexGuard,
    TriggerSource, TriggerSourceKind, SHARED_TRIGGER_MUTEX_NAME,
};

use crate::dbus_previewer::{
    has_md_extension, DbusPreviewMethod, ForwardReason, NautilusPreviewerRouter,
    PreviewRouteDecision, SystemPreviewerForwarder, SystemPreviewerProcessForwarder,
};
use crate::target::{DisplayServerKind, SessionContext};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinuxTriggerMode {
    NautilusPreviewer,
    OpenWith,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreviewDispatchOutcome {
    Preview(PathBuf),
    Forward {
        uris: Vec<String>,
        reason: ForwardReason,
    },
    Close,
}

#[derive(Debug)]
pub struct NautilusTriggerSource<F: SystemPreviewerForwarder = SystemPreviewerProcessForwarder> {
    session: SessionContext,
    mode: LinuxTriggerMode,
    router: NautilusPreviewerRouter,
    forwarder: F,
    _trigger_mutex: Option<TriggerMutexGuard>,
    pending_events: VecDeque<TriggerEvent>,
    monitors: Vec<MonitorMetadata>,
    anchor: ScreenPoint,
    file_reads: usize,
    preview_visible: bool,
    last_open_via: Option<OpenVia>,
}

impl NautilusTriggerSource<SystemPreviewerProcessForwarder> {
    pub fn with_runtime_mutex(
        session: SessionContext,
        mode: LinuxTriggerMode,
        runtime_dir: &std::path::Path,
        verify_disk_target: bool,
    ) -> std::io::Result<Self> {
        let mutex_guard = try_acquire_trigger_mutex(runtime_dir, SHARED_TRIGGER_MUTEX_NAME)?;
        let trigger_installed = mutex_guard.is_some();
        Ok(Self {
            session,
            mode,
            router: NautilusPreviewerRouter::new(
                trigger_installed,
                mode == LinuxTriggerMode::OpenWith,
                verify_disk_target,
            ),
            forwarder: SystemPreviewerProcessForwarder::new(),
            _trigger_mutex: mutex_guard,
            pending_events: VecDeque::new(),
            monitors: Vec::new(),
            anchor: ScreenPoint::new(120.0, 120.0),
            file_reads: 0,
            preview_visible: false,
            last_open_via: None,
        })
    }
}

impl<F: SystemPreviewerForwarder> NautilusTriggerSource<F> {
    pub fn new(
        session: SessionContext,
        mode: LinuxTriggerMode,
        other_edition_holds_trigger: bool,
        verify_disk_target: bool,
        forwarder: F,
    ) -> Self {
        let trigger_installed = !other_edition_holds_trigger;
        Self {
            session,
            mode,
            router: NautilusPreviewerRouter::new(
                trigger_installed,
                mode == LinuxTriggerMode::OpenWith,
                verify_disk_target,
            ),
            forwarder,
            _trigger_mutex: None,
            pending_events: VecDeque::new(),
            monitors: Vec::new(),
            anchor: ScreenPoint::new(120.0, 120.0),
            file_reads: 0,
            preview_visible: false,
            last_open_via: None,
        }
    }

    pub fn session(&self) -> &SessionContext {
        &self.session
    }

    pub fn mode(&self) -> LinuxTriggerMode {
        self.mode
    }

    pub fn trigger_installed(&self) -> bool {
        self.router.trigger_installed
    }

    pub fn file_reads(&self) -> usize {
        self.file_reads
    }

    pub fn is_preview_visible(&self) -> bool {
        self.preview_visible
    }

    pub fn clear_active_preview(&mut self) {
        self.preview_visible = false;
        self.router.clear_active_preview();
    }

    pub fn last_open_via(&self) -> Option<OpenVia> {
        self.last_open_via
    }

    pub fn set_monitors(&mut self, monitors: Vec<MonitorMetadata>) {
        self.monitors = monitors;
    }

    pub fn set_anchor(&mut self, anchor: ScreenPoint) {
        self.anchor = anchor;
    }

    /// Linux never intercepts or consumes any keyboard events (Wayland + X11 contract).
    pub fn handle_keyboard_event_passthrough(&self) -> &'static str {
        "pass"
    }

    pub fn handle_dbus_show_file(
        &mut self,
        uri: &str,
        xid: i32,
        close_if_already_shown: bool,
    ) -> PreviewDispatchOutcome {
        self.dispatch_dbus_method(DbusPreviewMethod::ShowFile {
            uri: uri.to_string(),
            xid,
            close_if_already_shown,
        })
    }

    pub fn handle_dbus_show_files(
        &mut self,
        uris: &[String],
        close_if_already_shown: bool,
    ) -> PreviewDispatchOutcome {
        self.dispatch_dbus_method(DbusPreviewMethod::ShowFiles {
            uris: uris.to_vec(),
            close_if_already_shown,
        })
    }

    pub fn handle_dbus_close(&mut self) -> PreviewDispatchOutcome {
        self.dispatch_dbus_method(DbusPreviewMethod::Close)
    }

    pub fn dispatch_dbus_method(&mut self, call: DbusPreviewMethod) -> PreviewDispatchOutcome {
        match self.router.route(call) {
            PreviewRouteDecision::Preview(path) => {
                self.preview_visible = true;
                self.last_open_via = Some(OpenVia::Space);
                self.pending_events
                    .push_back(TriggerEvent::PreviewRequest(path.clone()));
                PreviewDispatchOutcome::Preview(path)
            }
            PreviewRouteDecision::Forward { uris, reason } => {
                let _ = self.forwarder.forward_uris(&uris, reason);
                PreviewDispatchOutcome::Forward { uris, reason }
            }
            PreviewRouteDecision::Close => {
                self.preview_visible = false;
                self.pending_events.push_back(TriggerEvent::Close);
                PreviewDispatchOutcome::Close
            }
        }
    }

    pub fn handle_open_with_uri(&mut self, raw: &str) -> Option<PathBuf> {
        let trimmed = raw.trim();
        if trimmed.ends_with('/') {
            return None;
        }
        if trimmed.contains("://") && !trimmed.starts_with("file://") {
            return None;
        }
        let path = normalize_entry_path(trimmed)?;
        if !path.is_absolute() || !has_md_extension(&path) {
            return None;
        }
        if self.router.verify_disk_target && !path.is_file() {
            return None;
        }
        self.preview_visible = true;
        self.last_open_via = Some(OpenVia::OpenWith);
        self.pending_events
            .push_back(TriggerEvent::PreviewRequest(path.clone()));
        Some(path)
    }

    pub fn load_for_active_preview(
        &mut self,
        path: &std::path::Path,
    ) -> Result<(fastmd_contracts::LoadedDocument, Fingerprint), HostError> {
        self.file_reads += 1;
        load_markdown_document(path).map_err(|err| {
            HostError::new(
                HostErrorCode::DocumentLoadFailed,
                err.to_string(),
                PlatformId::UbuntuGnomeFiles,
                true,
            )
        })
    }
}

impl<F: SystemPreviewerForwarder> TriggerSource for NautilusTriggerSource<F> {
    fn source_kind(&self) -> TriggerSourceKind {
        if self.trigger_installed() && self.mode == LinuxTriggerMode::NautilusPreviewer {
            TriggerSourceKind::FileManagerSelection
        } else {
            TriggerSourceKind::FileAssociation
        }
    }

    fn capabilities(&self) -> HostCapabilities {
        HostCapabilities {
            supports_front_surface_detection: true,
            supports_preview_trigger: self.trigger_installed()
                && self.mode == LinuxTriggerMode::NautilusPreviewer,
            supports_preview_window: true,
            supports_inline_editing: true,
            supports_multi_monitor_placement: true,
            supports_background_toggle: true,
            supports_paging: true,
        }
    }

    fn frontmost_surface(&self) -> Result<FrontSurface, HostError> {
        let surface_id = match self.session.display_server {
            DisplayServerKind::Wayland => "wayland:org.gnome.Nautilus",
            DisplayServerKind::X11 => "x11:org.gnome.Nautilus",
        };
        Ok(FrontSurface {
            platform_id: PlatformId::UbuntuGnomeFiles,
            surface_kind: FrontSurfaceKind::GnomeFilesListView,
            app_identifier: "org.gnome.Nautilus".to_string(),
            window_title: Some("Files".to_string()),
            directory: None,
            stable_identity: Some(FrontSurfaceIdentity::new(surface_id)),
            expected_host: self.session.is_supported_surface(),
            focused_text_input: FocusedTextInputState::default(),
        })
    }

    fn monitors(&self) -> Result<Vec<MonitorMetadata>, HostError> {
        Ok(self.monitors.clone())
    }

    fn poll_event(&mut self) -> Result<Option<TriggerEvent>, HostError> {
        Ok(self.pending_events.pop_front())
    }

    fn placement_anchor(&self) -> Result<ScreenPoint, HostError> {
        Ok(self.anchor.clone())
    }

    fn open_preview_window(&self, request: &PreviewWindowRequest) -> Result<(), HostError> {
        if !request.document.is_local_markdown_file()
            && request.document.origin != DocumentOrigin::LocalFileSystem
        {
            return Err(HostError::new(
                HostErrorCode::WindowOperationFailed,
                "cannot open preview for non-local document",
                PlatformId::UbuntuGnomeFiles,
                true,
            ));
        }
        Ok(())
    }

    fn hide_preview_window(&self, _reason: CloseReason) -> Result<(), HostError> {
        Ok(())
    }

    fn save_markdown(
        &self,
        document: &ResolvedDocument,
        replacement_markdown: &str,
    ) -> Result<(), HostError> {
        if document.origin != DocumentOrigin::LocalFileSystem
            || document.kind != DocumentKind::File
            || !document.is_local_markdown_file()
        {
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                "refusing to save non-local or non-markdown target",
                PlatformId::UbuntuGnomeFiles,
                true,
            ));
        }
        let path = std::path::Path::new(document.path.as_str());
        let (_, fp) = load_markdown_document(path).map_err(|err| {
            HostError::new(
                HostErrorCode::DocumentSaveFailed,
                err.to_string(),
                PlatformId::UbuntuGnomeFiles,
                true,
            )
        })?;
        let current_lines: Vec<String> = std::fs::read_to_string(path)
            .map_err(|err| {
                HostError::new(
                    HostErrorCode::DocumentSaveFailed,
                    err.to_string(),
                    PlatformId::UbuntuGnomeFiles,
                    true,
                )
            })?
            .split('\n')
            .map(ToOwned::to_owned)
            .collect();
        let edit = fastmd_contracts::wire::DocumentEdit {
            start_line: 1,
            end_line: current_lines.len() as u64 + 1,
            lines: replacement_markdown
                .split('\n')
                .map(ToOwned::to_owned)
                .collect(),
        };
        let outcome = save_markdown_file_with_edit(path, &fp, &edit).map_err(|err| {
            HostError::new(
                HostErrorCode::DocumentSaveFailed,
                err.to_string(),
                PlatformId::UbuntuGnomeFiles,
                true,
            )
        })?;
        if outcome.status != fastmd_contracts::wire::SaveStatus::Saved {
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                outcome
                    .message
                    .unwrap_or_else(|| "save conflict or rejection".to_string()),
                PlatformId::UbuntuGnomeFiles,
                true,
            ));
        }
        Ok(())
    }
}
