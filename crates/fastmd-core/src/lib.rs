use std::cmp::Ordering;

use fastmd_contracts::{
    AppCommand, AppEvent, CloseReason, EditingPhase, FrontSurface, HintChipContract, LoadedDocument,
    MonitorMetadata, PageInput, PagingMotion, PreviewState, PreviewWindowRequest,
    ResolvedDocument, RuntimeDiagnostic, ScreenPoint, ScreenRect, PAGE_FIRST_SEGMENT_MS,
    PAGE_FRACTION, PAGE_MAX_OVERSHOOT_PX, PAGE_OVERSHOOT_FACTOR, PAGE_SETTLE_SEGMENT_MS,
    PRECISE_SCROLL_MULTIPLIER, PREVIEW_ASPECT_RATIO_DEN, PREVIEW_ASPECT_RATIO_NUM,
    PREVIEW_EDGE_INSET_PX, PREVIEW_MIN_AVAILABLE_HEIGHT_PX, PREVIEW_MIN_AVAILABLE_WIDTH_PX,
    PREVIEW_POINTER_OFFSET_PX, PREVIEW_WIDTH_TIERS_PX, STEPPED_SCROLL_MULTIPLIER,
};
use fastmd_render::{
    clamped_width_tier_index, find_block_for_editing_state, find_smallest_matching_block,
    width_px_for_index, BlockMapping,
};

pub mod document_policy;
pub mod nested_link;
pub mod save_copy;

#[derive(Debug, Clone)]
pub struct CoreEngine {
    state: PreviewState,
    last_monitor: Option<MonitorMetadata>,
}

impl Default for CoreEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl CoreEngine {
    pub fn new() -> Self {
        Self {
            state: PreviewState::default(),
            last_monitor: None,
        }
    }

    pub fn state(&self) -> &PreviewState {
        &self.state
    }

    pub fn dispatch_command(
        &mut self,
        command: AppCommand,
        blocks: &[BlockMapping],
    ) -> Vec<AppEvent> {
        match command {
            AppCommand::OpenPreview {
                front_surface,
                document,
                anchor,
                monitor,
                warmed_document,
            } => self.open_preview(front_surface, document, anchor, monitor, warmed_document),
            AppCommand::ClosePreview { reason } => self.hide_preview(reason),
            AppCommand::SetInteractionHot { hot } => {
                self.set_interaction_hot(hot);
                Vec::new()
            }
            AppCommand::AdjustWidthTier { delta, monitor } => {
                self.adjust_width_tier(delta, monitor)
            }
            AppCommand::ToggleBackgroundMode => self.toggle_background_mode(),
            AppCommand::ScrollPreview {
                raw_delta_y,
                precise,
            } => self.handle_scroll_input(raw_delta_y, precise),
            AppCommand::PagePreview { input } => self.handle_page_input(input),
            AppCommand::OutsideClick => self.outside_click(),
            AppCommand::FrontSurfaceChanged { front_surface } => {
                self.front_surface_changed(front_surface)
            }
            AppCommand::Escape => self.escape_pressed(),
            AppCommand::RequestEdit { target_line } => {
                self.begin_edit_at_line(target_line, blocks)
            }
            AppCommand::SaveEdit {
                replacement_markdown,
                replacement_source,
            } => self.save_edit(replacement_markdown, replacement_source),
            AppCommand::CompleteSave { success, .. } => self.complete_save(success),
            AppCommand::CancelEdit => self.cancel_edit(),
            AppCommand::ReportRuntimeDiagnostics { diagnostics } => {
                self.report_runtime_diagnostics(diagnostics)
            }
        }
    }

    pub fn open_preview(
        &mut self,
        front_surface: FrontSurface,
        document: ResolvedDocument,
        anchor: ScreenPoint,
        monitor: Option<MonitorMetadata>,
        warmed_document: Option<LoadedDocument>,
    ) -> Vec<AppEvent> {
        if let Some(monitor) = monitor {
            self.last_monitor = Some(monitor);
        }

        if self.state.editing.phase.is_locked() {
            return Vec::new();
        }
        if !front_surface.is_expected_host() || front_surface.blocks_space_trigger() {
            return Vec::new();
        }
        if !document.is_local_markdown_file() {
            return Vec::new();
        }

        let Some(mut request) = self.build_preview_request(document.clone(), anchor) else {
            return Vec::new();
        };
        request.warmed_document = warmed_document;

        self.state.current_document = Some(document);
        self.state.visibility.visible = true;
        self.state.visibility.last_request = Some(request.clone());
        self.state.interaction_hot = true;
        self.state.last_close_reason = None;

        vec![AppEvent::PreviewWindowRequested { request }]
    }

    pub fn set_interaction_hot(&mut self, hot: bool) {
        self.state.interaction_hot = hot;
        if let Some(request) = &mut self.state.visibility.last_request {
            request.interaction_hot = hot;
        }
    }

    pub fn adjust_width_tier(
        &mut self,
        delta: i8,
        monitor: Option<MonitorMetadata>,
    ) -> Vec<AppEvent> {
        if let Some(monitor) = monitor {
            self.last_monitor = Some(monitor);
        }
        if !self.can_consume_hot_interaction() {
            return Vec::new();
        }

        let next =
            clamped_width_tier_index(self.state.selected_width_tier_index as isize + delta as isize);
        if next == self.state.selected_width_tier_index {
            return Vec::new();
        }

        self.state.selected_width_tier_index = next;
        let mut events = vec![AppEvent::WidthTierChanged {
            selected_width_tier_index: next,
            requested_width_px: width_px_for_index(next),
        }];

        if let (Some(document), Some(anchor)) =
            (self.state.current_document.clone(), self.last_anchor())
        {
            if let Some(request) = self.build_preview_request(document, anchor) {
                self.state.visibility.last_request = Some(request.clone());
                events.push(AppEvent::PreviewWindowRequested { request });
            }
        }
        events
    }

    pub fn toggle_background_mode(&mut self) -> Vec<AppEvent> {
        if !self.can_consume_hot_interaction() {
            return Vec::new();
        }
        self.state.background_mode = self.state.background_mode.opposite();
        if let Some(request) = &mut self.state.visibility.last_request {
            request.background_mode = self.state.background_mode;
        }
        vec![AppEvent::BackgroundModeChanged {
            background_mode: self.state.background_mode,
        }]
    }

    pub fn handle_scroll_input(&mut self, raw_delta_y: f64, precise: bool) -> Vec<AppEvent> {
        if !self.can_consume_hot_interaction() {
            return Vec::new();
        }
        let delta_y = normalized_scroll_delta(raw_delta_y, precise);
        if delta_y.abs() <= 0.01 {
            return Vec::new();
        }
        self.state.paging.last_scroll_delta_y = Some(delta_y);
        vec![AppEvent::ScrollApplied { delta_y }]
    }

    pub fn handle_page_input(&mut self, input: PageInput) -> Vec<AppEvent> {
        if !self.can_consume_hot_interaction() {
            return Vec::new();
        }
        let motion = sticky_page_motion(input);
        self.state.paging.last_motion = Some(motion.clone());
        vec![AppEvent::PageMotionRequested { motion }]
    }

    pub fn outside_click(&mut self) -> Vec<AppEvent> {
        self.hide_preview(CloseReason::OutsideClick)
    }

    pub fn front_surface_changed(&mut self, front_surface: FrontSurface) -> Vec<AppEvent> {
        if front_surface.is_expected_host() {
            return Vec::new();
        }
        self.hide_preview(CloseReason::AppSwitch)
    }

    pub fn escape_pressed(&mut self) -> Vec<AppEvent> {
        self.hide_preview(CloseReason::Escape)
    }

    pub fn begin_edit_at_line(
        &mut self,
        target_line: u32,
        blocks: &[BlockMapping],
    ) -> Vec<AppEvent> {
        if !self.state.visibility.visible || self.state.editing.phase.is_locked() {
            return Vec::new();
        }
        let Some(block) = find_smallest_matching_block(blocks, target_line) else {
            return Vec::new();
        };
        self.state.editing.phase = EditingPhase::Active;
        self.state.editing.target_start_line = Some(block.start_line);
        self.state.editing.target_end_line = Some(block.end_line);
        self.state.editing.draft_markdown = None;
        self.state.editing.draft_source = None;
        vec![AppEvent::EditSessionChanged {
            editing: self.state.editing.clone(),
        }]
    }

    pub fn save_edit(
        &mut self,
        replacement_markdown: String,
        replacement_source: String,
    ) -> Vec<AppEvent> {
        if self.state.editing.phase != EditingPhase::Active {
            return Vec::new();
        }
        let Some(document) = self.state.current_document.clone() else {
            return Vec::new();
        };
        self.state.editing.phase = EditingPhase::Saving;
        self.state.editing.draft_markdown = Some(replacement_markdown.clone());
        self.state.editing.draft_source = Some(replacement_source);
        vec![AppEvent::MarkdownSaveRequested {
            document,
            replacement_markdown,
        }]
    }

    pub fn complete_save(&mut self, success: bool) -> Vec<AppEvent> {
        if self.state.editing.phase != EditingPhase::Saving {
            return Vec::new();
        }
        if success {
            self.state.editing.phase = EditingPhase::Inactive;
            self.state.editing.target_start_line = None;
            self.state.editing.target_end_line = None;
            self.state.editing.draft_markdown = None;
            self.state.editing.draft_source = None;
        } else {
            self.state.editing.phase = EditingPhase::Active;
        }
        vec![AppEvent::EditSessionChanged {
            editing: self.state.editing.clone(),
        }]
    }

    pub fn cancel_edit(&mut self) -> Vec<AppEvent> {
        if self.state.editing.phase != EditingPhase::Active {
            return Vec::new();
        }
        self.state.editing.phase = EditingPhase::Inactive;
        self.state.editing.target_start_line = None;
        self.state.editing.target_end_line = None;
        self.state.editing.draft_markdown = None;
        self.state.editing.draft_source = None;
        vec![AppEvent::EditSessionChanged {
            editing: self.state.editing.clone(),
        }]
    }

    pub fn report_runtime_diagnostics(
        &mut self,
        diagnostics: Vec<RuntimeDiagnostic>,
    ) -> Vec<AppEvent> {
        if diagnostics.is_empty() {
            return Vec::new();
        }
        vec![AppEvent::RuntimeDiagnosticsReported { diagnostics }]
    }

    pub fn editing_block(&self, blocks: &[BlockMapping]) -> Option<BlockMapping> {
        find_block_for_editing_state(blocks, &self.state.editing)
    }

    fn can_consume_hot_interaction(&self) -> bool {
        self.state.visibility.visible
            && self.state.interaction_hot
            && !self.state.editing.phase.is_locked()
    }

    fn hide_preview(&mut self, reason: CloseReason) -> Vec<AppEvent> {
        if !self.state.visibility.visible || self.state.editing.phase.is_locked() {
            return Vec::new();
        }
        self.state.current_document = None;
        self.state.visibility.visible = false;
        self.state.visibility.last_request = None;
        self.state.interaction_hot = false;
        self.state.last_close_reason = Some(reason);
        vec![AppEvent::PreviewWindowHidden { reason }]
    }

    fn build_preview_request(
        &self,
        document: ResolvedDocument,
        anchor: ScreenPoint,
    ) -> Option<PreviewWindowRequest> {
        let monitor = self.last_monitor.as_ref()?;
        let requested_width_px = width_px_for_index(self.state.selected_width_tier_index);
        let frame = preview_frame_for_anchor(&anchor, &monitor.visible_frame, requested_width_px);
        Some(PreviewWindowRequest {
            title: document.display_name.clone(),
            document,
            anchor,
            frame,
            selected_width_tier_index: self.state.selected_width_tier_index,
            requested_width_px,
            background_mode: self.state.background_mode,
            interaction_hot: self.state.interaction_hot || !self.state.visibility.visible,
            monitor_id: Some(monitor.id.clone()),
            warmed_document: None,
        })
    }

    fn last_anchor(&self) -> Option<ScreenPoint> {
        self.state
            .visibility
            .last_request
            .as_ref()
            .map(|request| request.anchor.clone())
    }
}

pub fn normalized_scroll_delta(raw_delta_y: f64, precise: bool) -> f64 {
    let multiplier = if precise {
        PRECISE_SCROLL_MULTIPLIER
    } else {
        STEPPED_SCROLL_MULTIPLIER
    };
    -raw_delta_y * multiplier
}

pub fn sticky_page_motion(input: PageInput) -> PagingMotion {
    PagingMotion {
        direction: input.direction(),
        page_fraction: PAGE_FRACTION,
        overshoot_factor: PAGE_OVERSHOOT_FACTOR,
        max_overshoot_px: PAGE_MAX_OVERSHOOT_PX,
        first_segment_ms: PAGE_FIRST_SEGMENT_MS,
        settle_segment_ms: PAGE_SETTLE_SEGMENT_MS,
    }
}

pub fn select_monitor_for_anchor<'a>(
    monitors: &'a [MonitorMetadata],
    anchor: &ScreenPoint,
) -> Option<&'a MonitorMetadata> {
    monitors
        .iter()
        .min_by(|lhs, rhs| compare_monitors_for_anchor(lhs, rhs, anchor))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MonitorSelectionMode {
    ContainingVisibleFrame,
    NearestVisibleFrameFallback,
}

impl MonitorSelectionMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::ContainingVisibleFrame => "containing visible frame",
            Self::NearestVisibleFrameFallback => "nearest visible frame fallback",
        }
    }
}

pub fn monitor_selection_mode(
    selected_monitor: &MonitorMetadata,
    anchor: &ScreenPoint,
) -> MonitorSelectionMode {
    if selected_monitor.contains_point_in_visible_frame(anchor) {
        MonitorSelectionMode::ContainingVisibleFrame
    } else {
        MonitorSelectionMode::NearestVisibleFrameFallback
    }
}

pub fn shared_core_hint_chip_contract(state: &PreviewState) -> HintChipContract {
    state.hint_chip_contract()
}

fn compare_monitors_for_anchor(
    lhs: &MonitorMetadata,
    rhs: &MonitorMetadata,
    anchor: &ScreenPoint,
) -> Ordering {
    let lhs_contains = lhs.contains_point_in_visible_frame(anchor);
    let rhs_contains = rhs.contains_point_in_visible_frame(anchor);
    if lhs_contains != rhs_contains {
        return if lhs_contains {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }

    let lhs_distance = lhs.distance_squared_to_visible_frame(anchor);
    let rhs_distance = rhs.distance_squared_to_visible_frame(anchor);
    match lhs_distance
        .partial_cmp(&rhs_distance)
        .unwrap_or(Ordering::Equal)
    {
        Ordering::Equal => {}
        ordering => return ordering,
    }

    if lhs.is_primary != rhs.is_primary {
        return if lhs.is_primary {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }

    lhs.id.cmp(&rhs.id)
}

pub fn preview_frame_for_anchor(
    anchor: &ScreenPoint,
    visible_frame: &ScreenRect,
    requested_width_px: u32,
) -> ScreenRect {
    let aspect_ratio = f64::from(PREVIEW_ASPECT_RATIO_NUM) / f64::from(PREVIEW_ASPECT_RATIO_DEN);
    let edge_inset = PREVIEW_EDGE_INSET_PX;
    let pointer_offset = PREVIEW_POINTER_OFFSET_PX;
    let available_width =
        (visible_frame.width - edge_inset * 2.0).max(PREVIEW_MIN_AVAILABLE_WIDTH_PX);
    let available_height =
        (visible_frame.height - edge_inset * 2.0).max(PREVIEW_MIN_AVAILABLE_HEIGHT_PX);
    let max_fit_width = available_width.min(available_height * aspect_ratio);
    let max_fit_height = max_fit_width / aspect_ratio;

    let requested_width = f64::from(requested_width_px);
    let requested_height = requested_width / aspect_ratio;
    let width = requested_width.min(max_fit_width);
    let height = requested_height.min(max_fit_height);

    let min_x = visible_frame.min_x() + edge_inset;
    let max_x = visible_frame.max_x() - width - edge_inset;
    let min_y = visible_frame.min_y() + edge_inset;
    let max_y = visible_frame.max_y() - height - edge_inset;

    let mut origin_x = anchor.x + pointer_offset;
    let mut origin_y = anchor.y - height - pointer_offset;

    if origin_x > max_x {
        origin_x = anchor.x - width - pointer_offset;
    }
    origin_x = origin_x.clamp(min_x, max_x.max(min_x));

    if origin_y < min_y {
        origin_y = anchor.y + pointer_offset;
    }
    origin_y = origin_y.clamp(min_y, max_y.max(min_y));

    ScreenRect::new(origin_x, origin_y, width, height)
}

pub fn width_tiers() -> &'static [u32; 4] {
    &PREVIEW_WIDTH_TIERS_PX
}

#[cfg(test)]
mod tests {
    use fastmd_contracts::{
        BackgroundMode, DocumentKind, DocumentOrigin, FocusedTextInputState, FrontSurfaceKind,
        PlatformId,
    };
    use fastmd_render::BlockKind;

    use super::*;

    fn file_manager_surface() -> FrontSurface {
        FrontSurface {
            platform_id: PlatformId::UbuntuGnomeFiles,
            surface_kind: FrontSurfaceKind::GnomeFilesListView,
            app_identifier: "org.gnome.Nautilus".to_string(),
            window_title: Some("Notes".to_string()),
            directory: Some("/srv/notes".into()),
            stable_identity: None,
            expected_host: true,
            focused_text_input: FocusedTextInputState::default(),
        }
    }

    fn sample_monitor() -> MonitorMetadata {
        MonitorMetadata {
            id: "display-1".to_string(),
            name: None,
            frame: ScreenRect::new(0.0, 0.0, 2560.0, 1440.0),
            visible_frame: ScreenRect::new(0.0, 28.0, 2560.0, 1412.0),
            scale_factor: 1.0,
            is_primary: true,
        }
    }

    fn sample_doc() -> ResolvedDocument {
        ResolvedDocument::new(
            "/srv/notes/guide.md",
            "guide.md",
            DocumentOrigin::LocalFileSystem,
            DocumentKind::File,
        )
    }

    #[test]
    fn opens_preview_only_for_valid_local_md_on_expected_host() {
        let mut engine = CoreEngine::new();
        let events = engine.open_preview(
            file_manager_surface(),
            sample_doc(),
            ScreenPoint::new(200.0, 300.0),
            Some(sample_monitor()),
            None,
        );
        assert_eq!(events.len(), 1);
        assert!(engine.state().visibility.visible);

        let mut renaming = file_manager_surface();
        renaming.focused_text_input.active = true;
        let blocked = engine.open_preview(
            renaming,
            ResolvedDocument::new(
                "/srv/notes/other.md",
                "other.md",
                DocumentOrigin::LocalFileSystem,
                DocumentKind::File,
            ),
            ScreenPoint::new(220.0, 320.0),
            None,
            None,
        );
        assert!(blocked.is_empty());
    }

    #[test]
    fn edit_lock_blocks_dismissal_and_resizing_until_completed() {
        let mut engine = CoreEngine::new();
        engine.open_preview(
            file_manager_surface(),
            sample_doc(),
            ScreenPoint::new(200.0, 300.0),
            Some(sample_monitor()),
            None,
        );
        let blocks = vec![BlockMapping {
            block_id: 0,
            kind: BlockKind::Paragraph,
            start_line: 0,
            end_line: 2,
        }];
        engine.dispatch_command(AppCommand::RequestEdit { target_line: 1 }, &blocks);
        assert!(engine.dispatch_command(AppCommand::Escape, &blocks).is_empty());
        assert!(engine
            .dispatch_command(AppCommand::AdjustWidthTier { delta: 1, monitor: None }, &blocks)
            .is_empty());

        engine.dispatch_command(AppCommand::CancelEdit, &blocks);
        engine.dispatch_command(AppCommand::ToggleBackgroundMode, &blocks);
        assert_eq!(engine.state().background_mode, BackgroundMode::Black);
        engine.dispatch_command(AppCommand::Escape, &blocks);
        assert!(!engine.state().visibility.visible);
    }

    #[test]
    fn frame_repositions_before_shrinking_inside_visible_bounds() {
        let visible = ScreenRect::new(0.0, 0.0, 1280.0, 800.0);
        let frame = preview_frame_for_anchor(&ScreenPoint::new(1240.0, 760.0), &visible, 960);
        assert_eq!(frame.width, 960.0);
        assert_eq!(frame.height, 720.0);
        assert!(frame.min_x() >= visible.min_x() + 12.0);
        assert!(frame.max_x() <= visible.max_x() - 12.0);
        assert!(frame.min_y() >= visible.min_y() + 12.0);
        assert!(frame.max_y() <= visible.max_y() - 12.0);
    }
}
