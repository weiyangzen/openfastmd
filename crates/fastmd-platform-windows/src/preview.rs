use std::{collections::BTreeMap, fmt};

use fastmd_contracts::{
    AppCommand, AppEvent, LoadedDocument, PreviewState, ResolvedDocument, ScreenPoint,
};
use fastmd_core::{CoreEngine, document_policy::load_markdown_document};
use fastmd_render::{BlockMapping, PreviewModel, preview_model_from_loaded_document};

use crate::{
    AdapterError, CoordinateProbeError, ExplorerAdapter, FrontmostProbeError,
    FrontmostSurfaceProbe, WindowsCoordinateTranslation,
};

#[derive(Debug, Clone)]
struct WarmedPreviewEntry {
    loaded_document: LoadedDocument,
    preview_model: PreviewModel,
}

#[derive(Debug, Default)]
pub struct WindowsPreviewLoop {
    adapter: ExplorerAdapter,
    engine: CoreEngine,
    warmed_previews: BTreeMap<String, WarmedPreviewEntry>,
}

#[derive(Debug)]
pub enum PreviewLoopError {
    Adapter(AdapterError),
    FrontmostProbe(FrontmostProbeError),
    CoordinateProbe(CoordinateProbeError),
}

impl fmt::Display for PreviewLoopError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Adapter(err) => write!(f, "{err}"),
            Self::FrontmostProbe(err) => write!(f, "{err}"),
            Self::CoordinateProbe(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for PreviewLoopError {}

impl WindowsPreviewLoop {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn state(&self) -> &PreviewState {
        self.engine.state()
    }

    pub fn adapter(&self) -> &ExplorerAdapter {
        &self.adapter
    }

    pub fn dispatch_command(
        &mut self,
        command: AppCommand,
        blocks: &[BlockMapping],
    ) -> Vec<AppEvent> {
        self.engine.dispatch_command(command, blocks)
    }

    pub fn handle_explicit_preview(
        &mut self,
        frontmost: &FrontmostSurfaceProbe,
        document: ResolvedDocument,
        anchor: ScreenPoint,
        coords: &WindowsCoordinateTranslation,
    ) -> Vec<AppEvent> {
        let warmed = self.warm_local_document(&document);
        let command = AppCommand::OpenPreview {
            front_surface: frontmost.observed_surface.clone(),
            document,
            anchor,
            monitor: Some(coords.selected_monitor.clone()),
            warmed_document: warmed,
        };
        self.engine.dispatch_command(command, &[])
    }

    pub fn warmed_model(&self, path: &str) -> Option<&PreviewModel> {
        self.warmed_previews.get(path).map(|e| &e.preview_model)
    }

    fn warm_local_document(&mut self, document: &ResolvedDocument) -> Option<LoadedDocument> {
        if let Some(entry) = self.warmed_previews.get(document.path.as_str()) {
            return Some(entry.loaded_document.clone());
        }
        let (loaded, _) = load_markdown_document(std::path::Path::new(document.path.as_str())).ok()?;
        let model = preview_model_from_loaded_document(
            &loaded,
            self.engine.state().selected_width_tier_index,
            self.engine.state().background_mode,
        );
        self.warmed_previews.insert(
            document.path.as_str().to_string(),
            WarmedPreviewEntry {
                loaded_document: loaded.clone(),
                preview_model: model,
            },
        );
        Some(loaded)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use fastmd_contracts::{DocumentKind, DocumentOrigin, MonitorMetadata, ScreenRect};

    #[test]
    fn explicit_preview_opens_for_valid_explorer_probe() {
        let dir = std::env::temp_dir().join(format!("fastmd-win-prev-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let file = dir.join("sample.md");
        std::fs::write(&file, "# Hello\n").expect("write md");
        let canonical = std::fs::canonicalize(&file).expect("canonical");

        let mut loop_state = WindowsPreviewLoop::new();
        let frontmost = loop_state
            .adapter()
            .classify_frontmost_probe_output(
                r#"{"foreground_window_id":"hwnd:1","shell_window_id":"hwnd:1","process_id":1,"process_image_name":"explorer.exe","window_class":"CabinetWClass"}"#,
            )
            .expect("probe");
        let coords = WindowsCoordinateTranslation {
            cursor: ScreenPoint::new(100.0, 100.0),
            monitors: vec![],
            selected_monitor: MonitorMetadata {
                id: "m1".to_string(),
                name: None,
                frame: ScreenRect::new(0.0, 0.0, 1920.0, 1080.0),
                visible_frame: ScreenRect::new(0.0, 0.0, 1920.0, 1040.0),
                scale_factor: 1.0,
                is_primary: true,
            },
            api_stack: &crate::WINDOWS_COORDINATE_API_STACK,
            notes: "test",
        };
        let events = loop_state.handle_explicit_preview(
            &frontmost,
            ResolvedDocument::new(
                canonical.to_string_lossy().as_ref(),
                "sample.md",
                DocumentOrigin::LocalFileSystem,
                DocumentKind::File,
            ),
            ScreenPoint::new(100.0, 100.0),
            &coords,
        );
        assert_eq!(events.len(), 1);
        assert!(loop_state.state().visibility.visible);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
