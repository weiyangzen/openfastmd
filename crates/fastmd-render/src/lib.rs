use fastmd_contracts::{
    shared_hint_chip_contract, BackgroundMode, EditingState, HintChipContract, LoadedDocument,
    PreviewWindowRequest, RuntimeDiagnostic, PREVIEW_ASPECT_RATIO_DEN, PREVIEW_ASPECT_RATIO_NUM,
    PREVIEW_WIDTH_TIERS_PX,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MarkdownFeature {
    Heading,
    Paragraph,
    Emphasis,
    Strong,
    FencedCode,
    SyntaxHighlightedCode,
    Blockquote,
    TaskList,
    Table,
    Mermaid,
    Math,
    Image,
    Footnote,
    HtmlBlock,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BlockKind {
    Heading,
    Paragraph,
    Blockquote,
    BulletList,
    OrderedList,
    Table,
    FencedCode,
    CodeBlock,
    HtmlBlock,
    HorizontalRule,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockMapping {
    pub block_id: usize,
    pub kind: BlockKind,
    pub start_line: u32,
    pub end_line: u32,
}

impl BlockMapping {
    pub fn contains_line(&self, line: u32) -> bool {
        self.start_line <= line && line < self.end_line
    }

    pub fn span_len(&self) -> u32 {
        self.end_line.saturating_sub(self.start_line)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemeVariables {
    pub page_bg: String,
    pub surface: String,
    pub surface_strong: String,
    pub border: String,
    pub text: String,
    pub muted: String,
    pub accent: String,
    pub accent_soft: String,
    pub quote: String,
    pub code_bg: String,
    pub editor_bg: String,
    pub editor_border: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MarkdownRenderingContract {
    pub supported_features: Vec<MarkdownFeature>,
    pub width_tiers_px: Vec<u32>,
    pub aspect_ratio: f64,
    pub hint_chip: HintChipContract,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreviewDocumentModel {
    pub title: String,
    pub markdown: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreviewChromeModel {
    pub toolbar_eyebrow: String,
    pub hint_chip: HintChipContract,
    pub background_mode: BackgroundMode,
    pub selected_width_tier_index: usize,
    pub width_tiers_px: Vec<u32>,
    pub width_label_tooltip: String,
    pub width_label_aria_label: String,
    pub theme: ThemeVariables,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InlineEditorCopy {
    pub source_line_label: String,
    pub return_hint: String,
    pub status_text: String,
    pub save_label: String,
    pub cancel_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InlineEditorModel {
    pub block: BlockMapping,
    pub original_source: String,
    pub editable_source: String,
    pub source_line_label: String,
    pub return_hint: String,
    pub status_text: String,
    pub save_label: String,
    pub cancel_label: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreviewDiagnosticsModel {
    pub diagnostics: Vec<RuntimeDiagnostic>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PreviewModel {
    pub document: PreviewDocumentModel,
    pub chrome: PreviewChromeModel,
    pub block_mappings: Vec<BlockMapping>,
    pub inline_editor: Option<InlineEditorModel>,
    #[serde(default)]
    pub diagnostics: PreviewDiagnosticsModel,
}

pub fn preview_aspect_ratio() -> f64 {
    f64::from(PREVIEW_ASPECT_RATIO_NUM) / f64::from(PREVIEW_ASPECT_RATIO_DEN)
}

pub fn clamped_width_tier_index(index: isize) -> usize {
    let max = PREVIEW_WIDTH_TIERS_PX.len().saturating_sub(1) as isize;
    index.clamp(0, max) as usize
}

pub fn width_px_for_index(index: usize) -> u32 {
    PREVIEW_WIDTH_TIERS_PX[clamped_width_tier_index(index as isize)]
}

pub fn width_label(selected_width_tier_index: usize) -> String {
    hint_chip_contract(selected_width_tier_index).width_label
}

pub fn hint_chip_contract(selected_width_tier_index: usize) -> HintChipContract {
    shared_hint_chip_contract(selected_width_tier_index)
}

pub fn width_label_tooltip(selected_width_tier_index: usize) -> String {
    let clamped = clamped_width_tier_index(selected_width_tier_index as isize);
    let width_px = width_px_for_index(clamped);
    format!(
        "Preview width {}/{} ({width_px}px). Left/Right to resize.",
        clamped + 1,
        PREVIEW_WIDTH_TIERS_PX.len()
    )
}

pub fn width_label_aria_label(selected_width_tier_index: usize) -> String {
    let clamped = clamped_width_tier_index(selected_width_tier_index as isize);
    let width_px = width_px_for_index(clamped);
    format!(
        "Preview width {} of {}, {width_px} pixels",
        clamped + 1,
        PREVIEW_WIDTH_TIERS_PX.len()
    )
}

pub fn inline_editor_copy(start_line: u32, end_line: u32) -> InlineEditorCopy {
    let end = end_line.max(start_line.saturating_add(1));
    InlineEditorCopy {
        source_line_label: format!("Lines {}-{}", start_line.saturating_add(1), end),
        return_hint: "Cmd/Ctrl+Enter Save · Esc Cancel".to_string(),
        status_text: "Editing locked until Save or Cancel".to_string(),
        save_label: "Save".to_string(),
        cancel_label: "Cancel".to_string(),
    }
}

pub fn find_block_by_line_range(
    blocks: &[BlockMapping],
    start_line: u32,
    end_line: u32,
) -> Option<BlockMapping> {
    blocks
        .iter()
        .find(|block| block.start_line == start_line && block.end_line == end_line)
        .cloned()
}

pub fn find_block_for_editing_state(
    blocks: &[BlockMapping],
    editing: &EditingState,
) -> Option<BlockMapping> {
    let range = editing.target_line_range()?;
    find_block_by_line_range(blocks, range.start, range.end)
}

pub fn block_source_for_mapping(markdown: &str, block: &BlockMapping) -> Option<String> {
    let lines: Vec<&str> = markdown.split('\n').collect();
    let start = block.start_line as usize;
    let end = block.end_line as usize;
    if end <= start || end > lines.len() {
        return None;
    }
    Some(lines[start..end].join("\n"))
}

pub fn apply_inline_edit_to_markdown(
    markdown: &str,
    block: &BlockMapping,
    replacement_source: &str,
) -> Option<String> {
    let lines: Vec<&str> = markdown.split('\n').collect();
    let start = block.start_line as usize;
    let end = block.end_line as usize;
    if end <= start || end > lines.len() {
        return None;
    }
    let normalized = replacement_source.replace("\r\n", "\n");
    let replacement: Vec<&str> = normalized.split('\n').collect();
    Some(
        lines[..start]
            .iter()
            .copied()
            .chain(replacement.iter().copied())
            .chain(lines[end..].iter().copied())
            .collect::<Vec<_>>()
            .join("\n"),
    )
}

pub fn build_inline_editor_model(
    markdown: &str,
    block: &BlockMapping,
    editing: &EditingState,
) -> Option<InlineEditorModel> {
    let original_source = block_source_for_mapping(markdown, block)?;
    let copy = inline_editor_copy(block.start_line, block.end_line);
    let editable_source = editing
        .draft_source
        .clone()
        .unwrap_or_else(|| original_source.clone());

    Some(InlineEditorModel {
        block: block.clone(),
        original_source,
        editable_source,
        source_line_label: copy.source_line_label,
        return_hint: copy.return_hint,
        status_text: copy.status_text,
        save_label: copy.save_label,
        cancel_label: copy.cancel_label,
    })
}

pub fn build_inline_editor_model_for_editing_state(
    markdown: &str,
    blocks: &[BlockMapping],
    editing: &EditingState,
) -> Option<InlineEditorModel> {
    let block = find_block_for_editing_state(blocks, editing)?;
    build_inline_editor_model(markdown, &block, editing)
}

pub fn theme_variables(background_mode: BackgroundMode) -> ThemeVariables {
    match background_mode {
        BackgroundMode::White => ThemeVariables {
            page_bg: "#ffffff".to_string(),
            surface: "#ffffff".to_string(),
            surface_strong: "#ffffff".to_string(),
            border: "rgba(17, 17, 17, 0.12)".to_string(),
            text: "#111111".to_string(),
            muted: "#666666".to_string(),
            accent: "#111111".to_string(),
            accent_soft: "rgba(17, 17, 17, 0.08)".to_string(),
            quote: "#cccccc".to_string(),
            code_bg: "#f5f5f5".to_string(),
            editor_bg: "#fafafa".to_string(),
            editor_border: "rgba(17, 17, 17, 0.28)".to_string(),
        },
        BackgroundMode::Black => ThemeVariables {
            page_bg: "#000000".to_string(),
            surface: "#000000".to_string(),
            surface_strong: "#000000".to_string(),
            border: "rgba(255, 255, 255, 0.14)".to_string(),
            text: "#f5f5f5".to_string(),
            muted: "#b3b3b3".to_string(),
            accent: "#f5f5f5".to_string(),
            accent_soft: "rgba(255, 255, 255, 0.10)".to_string(),
            quote: "rgba(255, 255, 255, 0.24)".to_string(),
            code_bg: "#111111".to_string(),
            editor_bg: "#141414".to_string(),
            editor_border: "rgba(255, 255, 255, 0.36)".to_string(),
        },
    }
}

pub fn stage2_rendering_contract(selected_width_tier_index: usize) -> MarkdownRenderingContract {
    MarkdownRenderingContract {
        supported_features: vec![
            MarkdownFeature::Heading,
            MarkdownFeature::Paragraph,
            MarkdownFeature::Emphasis,
            MarkdownFeature::Strong,
            MarkdownFeature::FencedCode,
            MarkdownFeature::SyntaxHighlightedCode,
            MarkdownFeature::Blockquote,
            MarkdownFeature::TaskList,
            MarkdownFeature::Table,
            MarkdownFeature::Mermaid,
            MarkdownFeature::Math,
            MarkdownFeature::Image,
            MarkdownFeature::Footnote,
        ],
        width_tiers_px: PREVIEW_WIDTH_TIERS_PX.to_vec(),
        aspect_ratio: preview_aspect_ratio(),
        hint_chip: hint_chip_contract(selected_width_tier_index),
    }
}

pub fn preview_chrome_model(
    selected_width_tier_index: usize,
    background_mode: BackgroundMode,
) -> PreviewChromeModel {
    let clamped = clamped_width_tier_index(selected_width_tier_index as isize);
    PreviewChromeModel {
        toolbar_eyebrow: "Markdown Preview".to_string(),
        hint_chip: hint_chip_contract(clamped),
        background_mode,
        selected_width_tier_index: clamped,
        width_tiers_px: PREVIEW_WIDTH_TIERS_PX.to_vec(),
        width_label_tooltip: width_label_tooltip(clamped),
        width_label_aria_label: width_label_aria_label(clamped),
        theme: theme_variables(background_mode),
    }
}

pub fn preview_model(
    title: impl Into<String>,
    markdown: impl Into<String>,
    selected_width_tier_index: usize,
    background_mode: BackgroundMode,
    block_mappings: Vec<BlockMapping>,
    inline_editor: Option<InlineEditorModel>,
) -> PreviewModel {
    PreviewModel {
        document: PreviewDocumentModel {
            title: title.into(),
            markdown: markdown.into(),
        },
        chrome: preview_chrome_model(selected_width_tier_index, background_mode),
        block_mappings,
        inline_editor,
        diagnostics: PreviewDiagnosticsModel::default(),
    }
}

pub fn preview_model_from_loaded_document(
    loaded_document: &LoadedDocument,
    selected_width_tier_index: usize,
    background_mode: BackgroundMode,
) -> PreviewModel {
    preview_model(
        loaded_document.document.display_name.clone(),
        loaded_document.markdown.clone(),
        selected_width_tier_index,
        background_mode,
        Vec::new(),
        None,
    )
}

pub fn preview_model_from_prewarmed_request(
    request: &PreviewWindowRequest,
) -> Option<PreviewModel> {
    request.warmed_document.as_ref().map(|loaded_document| {
        preview_model_from_loaded_document(
            loaded_document,
            request.selected_width_tier_index,
            request.background_mode,
        )
    })
}

pub fn find_smallest_matching_block(blocks: &[BlockMapping], line: u32) -> Option<BlockMapping> {
    blocks
        .iter()
        .filter(|block| block.contains_line(line))
        .min_by_key(|block| (block.span_len(), block.start_line, block.block_id))
        .cloned()
}

#[cfg(test)]
mod tests {
    use fastmd_contracts::EditingPhase;

    use super::*;

    #[test]
    fn inline_edit_targets_smallest_matching_block_and_rewrites_range() {
        let blocks = vec![
            BlockMapping {
                block_id: 1,
                kind: BlockKind::Blockquote,
                start_line: 2,
                end_line: 6,
            },
            BlockMapping {
                block_id: 2,
                kind: BlockKind::Paragraph,
                start_line: 3,
                end_line: 5,
            },
        ];
        let target = find_smallest_matching_block(&blocks, 4).expect("matching block");
        assert_eq!(target.block_id, 2);

        let markdown = "# Title\n\n> Quote\n> line 1\n> line 2\n> end";
        let updated = apply_inline_edit_to_markdown(markdown, &target, "> updated")
            .expect("apply inline edit");
        assert_eq!(updated, "# Title\n\n> Quote\n> updated\n> end");
    }

    #[test]
    fn chrome_and_theme_stay_monochrome_neutral() {
        let white = theme_variables(BackgroundMode::White);
        let black = theme_variables(BackgroundMode::Black);
        assert_eq!(white.page_bg, "#ffffff");
        assert_eq!(black.page_bg, "#000000");

        let chrome = preview_chrome_model(1, BackgroundMode::White);
        assert_eq!(chrome.width_tiers_px, vec![560, 960, 1_440, 1_920]);
        assert_eq!(chrome.hint_chip.width_label, "← 2/4 →");

        let editing = EditingState {
            phase: EditingPhase::Active,
            target_start_line: Some(0),
            target_end_line: Some(1),
            draft_markdown: None,
            draft_source: None,
        };
        let editor = build_inline_editor_model("# hi\nbody", &BlockMapping {
            block_id: 0,
            kind: BlockKind::Heading,
            start_line: 0,
            end_line: 1,
        }, &editing)
        .expect("editor model");
        assert_eq!(editor.original_source, "# hi");
    }
}
