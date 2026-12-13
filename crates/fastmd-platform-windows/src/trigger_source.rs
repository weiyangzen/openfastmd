use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use fastmd_contracts::{
    CloseReason, FrontSurface, HostCapabilities, HostError, HostErrorCode, MonitorMetadata,
    PlatformId, PreviewWindowRequest, ResolvedDocument, ScreenPoint,
};
use fastmd_core::document_policy::{MAX_DOCUMENT_BYTES, canonicalize_same_dir_markdown};
use fastmd_platform::{TriggerEvent, TriggerSource, TriggerSourceKind};

#[cfg(target_os = "windows")]
use crate::coordinates::probe_monitor_layout_snapshot;
#[cfg(target_os = "windows")]
use crate::frontmost::probe_frontmost_window_snapshot;
use crate::frontmost::{FrontmostWindowSnapshot, resolve_frontmost_surface};
use crate::hook_policy::{HookEventProcessor, HookKeyEvent, HookKeyOutcome};
use crate::selection_cache::{
    ExplorerSelectionCache, ExplorerSelectionSnapshot, HookSignal,
};
#[cfg(target_os = "windows")]
use crate::win32_trigger::{Win32TriggerSession, foreground_explorer_anchor};

static SAVE_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Default)]
struct PreviewWindowState {
    last_request: Option<PreviewWindowRequest>,
    last_close_reason: Option<CloseReason>,
}

/// Windows 11 Explorer `TriggerSource` backed by an atomic Shell-updated selection cache
/// and a synchronous `WH_KEYBOARD_LL` hook decision core.
#[derive(Debug)]
pub struct WindowsTriggerSource {
    cache: Arc<ExplorerSelectionCache>,
    processor: Arc<HookEventProcessor>,
    trigger_installed: bool,
    fallback_notice: Option<String>,
    file_reads: AtomicUsize,
    frontmost_override: Option<FrontmostWindowSnapshot>,
    monitors_override: Option<Vec<MonitorMetadata>>,
    anchor_override: Option<ScreenPoint>,
    preview_state: Mutex<PreviewWindowState>,
    #[cfg(target_os = "windows")]
    _win32_session: Option<Win32TriggerSession>,
}

impl WindowsTriggerSource {
    /// Creates a deterministic headless trigger source (for tests, probes, and non-Windows hosts).
    pub fn new_headless(other_edition_holds_trigger: bool) -> Self {
        let trigger_installed = !other_edition_holds_trigger;
        let fallback_notice = other_edition_holds_trigger.then(|| {
            "Another FastMD edition already holds the Explorer Space trigger; using Open With fallback."
                .to_string()
        });
        Self {
            cache: Arc::new(ExplorerSelectionCache::new(trigger_installed)),
            processor: Arc::new(HookEventProcessor::new()),
            trigger_installed,
            fallback_notice,
            file_reads: AtomicUsize::new(0),
            frontmost_override: None,
            monitors_override: None,
            anchor_override: None,
            preview_state: Mutex::new(PreviewWindowState::default()),
            #[cfg(target_os = "windows")]
            _win32_session: None,
        }
    }

    /// Starts the live Windows 11 Explorer Shell WinEvent watcher and, if the cross-edition
    /// trigger mutex is free, the dedicated `WH_KEYBOARD_LL` hook thread.
    #[cfg(target_os = "windows")]
    pub fn start_live() -> Result<Self, HostError> {
        let cache = Arc::new(ExplorerSelectionCache::new(false));
        let processor = Arc::new(HookEventProcessor::new());
        let (session, trigger_installed) =
            Win32TriggerSession::start(Arc::clone(&cache), Arc::clone(&processor)).map_err(
                |message| {
                    HostError::new(
                        HostErrorCode::TriggerFailed,
                        message,
                        PlatformId::WindowsExplorer,
                        true,
                    )
                },
            )?;
        let fallback_notice = (!trigger_installed).then(|| {
            "Another FastMD edition already holds the Explorer Space trigger; using Open With fallback."
                .to_string()
        });
        Ok(Self {
            cache,
            processor,
            trigger_installed,
            fallback_notice,
            file_reads: AtomicUsize::new(0),
            frontmost_override: None,
            monitors_override: None,
            anchor_override: None,
            preview_state: Mutex::new(PreviewWindowState::default()),
            _win32_session: Some(session),
        })
    }

    pub fn with_frontmost_snapshot(mut self, snapshot: FrontmostWindowSnapshot) -> Self {
        self.frontmost_override = Some(snapshot);
        self
    }

    pub fn with_monitors(mut self, monitors: Vec<MonitorMetadata>) -> Self {
        self.monitors_override = Some(monitors);
        self
    }

    pub fn with_anchor(mut self, anchor: ScreenPoint) -> Self {
        self.anchor_override = Some(anchor);
        self
    }

    pub fn is_trigger_installed(&self) -> bool {
        self.trigger_installed
    }

    pub fn fallback_notice(&self) -> Option<&str> {
        self.fallback_notice.as_deref()
    }

    pub fn file_reads(&self) -> usize {
        self.file_reads.load(Ordering::Acquire)
    }

    pub fn cache(&self) -> &ExplorerSelectionCache {
        &self.cache
    }

    pub fn cache_arc(&self) -> Arc<ExplorerSelectionCache> {
        Arc::clone(&self.cache)
    }

    pub fn mark_selection_unknown(&self) {
        self.cache.mark_unknown();
    }

    pub fn update_selection_snapshot(&self, snapshot: ExplorerSelectionSnapshot) {
        self.cache.update_from_snapshot(snapshot);
    }

    pub fn handle_hook_key(&self, event: HookKeyEvent) -> HookKeyOutcome {
        self.processor.process_event(&self.cache, event)
    }

    pub fn last_opened_request(&self) -> Option<PreviewWindowRequest> {
        self.preview_state
            .lock()
            .ok()
            .and_then(|s| s.last_request.clone())
    }

    pub fn last_close_reason(&self) -> Option<CloseReason> {
        self.preview_state
            .lock()
            .ok()
            .and_then(|s| s.last_close_reason)
    }
}

impl TriggerSource for WindowsTriggerSource {
    fn source_kind(&self) -> TriggerSourceKind {
        if self.trigger_installed {
            TriggerSourceKind::FileManagerSelection
        } else {
            TriggerSourceKind::FileAssociation
        }
    }

    fn capabilities(&self) -> HostCapabilities {
        HostCapabilities {
            supports_front_surface_detection: true,
            supports_preview_trigger: self.trigger_installed,
            supports_preview_window: true,
            supports_inline_editing: true,
            supports_multi_monitor_placement: true,
            supports_background_toggle: true,
            supports_paging: true,
        }
    }

    fn frontmost_surface(&self) -> Result<FrontSurface, HostError> {
        if let Some(ref snapshot) = self.frontmost_override {
            return resolve_frontmost_surface(snapshot.clone()).map_err(|err| {
                HostError::new(
                    HostErrorCode::SurfaceUnavailable,
                    err.to_string(),
                    PlatformId::WindowsExplorer,
                    true,
                )
            });
        }
        #[cfg(target_os = "windows")]
        {
            let snapshot = probe_frontmost_window_snapshot().map_err(|err| {
                HostError::new(
                    HostErrorCode::SurfaceUnavailable,
                    err.to_string(),
                    PlatformId::WindowsExplorer,
                    true,
                )
            })?;
            resolve_frontmost_surface(snapshot).map_err(|err| {
                HostError::new(
                    HostErrorCode::SurfaceUnavailable,
                    err.to_string(),
                    PlatformId::WindowsExplorer,
                    true,
                )
            })
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err(HostError::new(
                HostErrorCode::UnsupportedOperation,
                "live Windows Explorer frontmost detection requires Windows",
                PlatformId::WindowsExplorer,
                true,
            ))
        }
    }

    fn monitors(&self) -> Result<Vec<MonitorMetadata>, HostError> {
        if let Some(ref monitors) = self.monitors_override {
            return Ok(monitors.clone());
        }
        #[cfg(target_os = "windows")]
        {
            probe_monitor_layout_snapshot()
                .map(|snap| snap.monitors)
                .map_err(|err| {
                    HostError::new(
                        HostErrorCode::WindowOperationFailed,
                        err.to_string(),
                        PlatformId::WindowsExplorer,
                        true,
                    )
                })
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err(HostError::new(
                HostErrorCode::UnsupportedOperation,
                "live Windows monitor enumeration requires Windows",
                PlatformId::WindowsExplorer,
                true,
            ))
        }
    }

    fn poll_event(&mut self) -> Result<Option<TriggerEvent>, HostError> {
        while let Some(signal) = self.cache.pop_hook_signal() {
            match signal {
                HookSignal::Preview { generation } => {
                    if let Some(path) = self.cache.cached_path_for_generation(generation) {
                        return Ok(Some(TriggerEvent::PreviewRequest(path)));
                    }
                    // Selection changed before the event drained; clear visible bit safely.
                    self.cache.set_preview_visible(false);
                }
                HookSignal::Close => return Ok(Some(TriggerEvent::Close)),
            }
        }
        Ok(None)
    }

    fn placement_anchor(&self) -> Result<ScreenPoint, HostError> {
        if let Some(ref anchor) = self.anchor_override {
            return Ok(anchor.clone());
        }
        #[cfg(target_os = "windows")]
        {
            if let Some(anchor) = foreground_explorer_anchor() {
                return Ok(anchor);
            }
            let monitors = self.monitors()?;
            let primary = monitors
                .iter()
                .find(|m| m.is_primary)
                .or_else(|| monitors.first())
                .ok_or_else(|| {
                    HostError::new(
                        HostErrorCode::WindowOperationFailed,
                        "no Windows monitor available for placement anchor",
                        PlatformId::WindowsExplorer,
                        true,
                    )
                })?;
            return Ok(ScreenPoint::new(
                primary.visible_frame.min_x() + 64.0,
                primary.visible_frame.min_y() + 64.0,
            ));
        }
        #[cfg(not(target_os = "windows"))]
        {
            Err(HostError::new(
                HostErrorCode::UnsupportedOperation,
                "live Windows placement anchor requires Windows",
                PlatformId::WindowsExplorer,
                true,
            ))
        }
    }

    fn open_preview_window(&self, request: &PreviewWindowRequest) -> Result<(), HostError> {
        self.cache.set_preview_visible(true);
        if let Ok(mut state) = self.preview_state.lock() {
            state.last_request = Some(request.clone());
            state.last_close_reason = None;
        }
        Ok(())
    }

    fn hide_preview_window(&self, reason: CloseReason) -> Result<(), HostError> {
        self.cache.set_preview_visible(false);
        if let Ok(mut state) = self.preview_state.lock() {
            state.last_close_reason = Some(reason);
        }
        Ok(())
    }

    fn save_markdown(
        &self,
        document: &ResolvedDocument,
        replacement_markdown: &str,
    ) -> Result<(), HostError> {
        if !document.is_local_markdown_file() {
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                "only local .md files can be saved",
                PlatformId::WindowsExplorer,
                true,
            ));
        }
        if replacement_markdown.len() > MAX_DOCUMENT_BYTES {
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                format!("document exceeds {MAX_DOCUMENT_BYTES} bytes"),
                PlatformId::WindowsExplorer,
                true,
            ));
        }
        let canonical = canonicalize_same_dir_markdown(Path::new(document.path.as_str()))
            .map_err(|err| {
                HostError::new(
                    HostErrorCode::DocumentSaveFailed,
                    err.to_string(),
                    PlatformId::WindowsExplorer,
                    true,
                )
            })?;
        let parent = canonical.parent().ok_or_else(|| {
            HostError::new(
                HostErrorCode::DocumentSaveFailed,
                "missing parent directory",
                PlatformId::WindowsExplorer,
                true,
            )
        })?;
        let name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("doc.md");
        let seq = SAVE_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp = parent.join(format!(".{name}.fastmd-tmp-{}-{seq}", std::process::id()));
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp)
            .map_err(|err| {
                HostError::new(
                    HostErrorCode::DocumentSaveFailed,
                    format!("open temp file failed: {err}"),
                    PlatformId::WindowsExplorer,
                    true,
                )
            })?;
        if let Err(err) = file
            .write_all(replacement_markdown.as_bytes())
            .and_then(|_| file.sync_all())
        {
            let _ = fs::remove_file(&tmp);
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                format!("write failed: {err}"),
                PlatformId::WindowsExplorer,
                true,
            ));
        }
        drop(file);
        if let Err(err) = fs::rename(&tmp, &canonical) {
            let _ = fs::remove_file(&tmp);
            return Err(HostError::new(
                HostErrorCode::DocumentSaveFailed,
                format!("atomic rename failed: {err}"),
                PlatformId::WindowsExplorer,
                true,
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::selection_cache::CachedSelectionItem;

    #[test]
    fn trigger_source_emits_preview_and_close_events_with_zero_selection_file_reads() {
        let mut source = WindowsTriggerSource::new_headless(false);
        assert_eq!(source.source_kind(), TriggerSourceKind::FileManagerSelection);
        assert!(source.capabilities().supports_preview_trigger);

        source.update_selection_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\plan.md", true, true)],
        });
        assert_eq!(source.file_reads(), 0);

        let open_outcome = source.handle_hook_key(HookKeyEvent::space(0, false));
        assert_eq!(open_outcome, HookKeyOutcome::ConsumePreview);
        assert_eq!(
            source.poll_event().expect("poll preview"),
            Some(TriggerEvent::PreviewRequest(std::path::PathBuf::from(
                r"C:\Notes\plan.md"
            )))
        );

        let close_outcome = source.handle_hook_key(HookKeyEvent::space(0, false));
        assert_eq!(close_outcome, HookKeyOutcome::ConsumeClose);
        assert_eq!(
            source.poll_event().expect("poll close"),
            Some(TriggerEvent::Close)
        );
        assert_eq!(source.file_reads(), 0);
    }

    #[test]
    fn second_edition_mutex_disables_trigger_and_sets_fallback_notice() {
        let mut source = WindowsTriggerSource::new_headless(true);
        assert_eq!(source.source_kind(), TriggerSourceKind::FileAssociation);
        assert!(!source.capabilities().supports_preview_trigger);
        assert!(source.fallback_notice().is_some());

        source.update_selection_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\plan.md", true, true)],
        });
        assert_eq!(
            source.handle_hook_key(HookKeyEvent::space(0, false)),
            HookKeyOutcome::Pass
        );
        assert_eq!(source.poll_event().expect("poll none"), None);
    }
}
