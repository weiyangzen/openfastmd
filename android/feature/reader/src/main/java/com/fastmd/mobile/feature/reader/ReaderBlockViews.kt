package com.fastmd.mobile.feature.reader

import android.graphics.Bitmap
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.fastmd.mobile.core.markdown.MarkdownInlineParser
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.render.MarkdownBlockId
import com.fastmd.mobile.core.render.MarkdownBlockKind
import com.fastmd.mobile.core.render.MarkdownInlineSpan
import com.fastmd.mobile.core.render.MarkdownRenderBlock
import com.fastmd.mobile.core.theme.LocalFastMdSemanticColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun MarkdownBlockPreview(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit = {},
    isEditable: Boolean = false,
    onEditBlock: ((MarkdownBlockId) -> Unit)? = null,
) {
    when (block.kind) {
        MarkdownBlockKind.Heading -> {
            val level = block.attributes["level"]?.toIntOrNull() ?: 1
            val style = when (level) {
                1 -> MaterialTheme.typography.headlineSmall.withFontTier(fontTier, scale = 1.55f)
                2 -> MaterialTheme.typography.titleLarge.withFontTier(fontTier, scale = 1.35f)
                3 -> MaterialTheme.typography.titleMedium.withFontTier(fontTier, scale = 1.2f)
                else -> MaterialTheme.typography.titleSmall.withFontTier(fontTier, scale = 1.08f)
            }
            MarkdownText(
                block = block,
                style = style,
                searchHighlight = searchHighlight,
                onLinkActivated = onLinkActivated,
            )
        }
        MarkdownBlockKind.HorizontalRule -> HorizontalDivider()
        MarkdownBlockKind.Blockquote -> BlockquoteBlock(block, fontTier, searchHighlight, onLinkActivated)
        MarkdownBlockKind.UnorderedList,
        MarkdownBlockKind.OrderedList,
        MarkdownBlockKind.TaskList,
        -> ListBlock(block, fontTier, searchHighlight, onLinkActivated)
        MarkdownBlockKind.Table -> TableBlock(block, fontTier, searchHighlight, onLinkActivated)
        MarkdownBlockKind.Mermaid -> DiagramBlockCard(
            block = block,
            fontTier = fontTier,
            searchHighlight = searchHighlight,
            isEditable = isEditable,
            onEditBlock = onEditBlock,
        )
        MarkdownBlockKind.CodeFence,
        MarkdownBlockKind.MathBlock,
        -> CodeLikeBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Image -> ImageBlock(block, fontTier, searchHighlight, onLinkActivated)
        MarkdownBlockKind.VideoHtml -> MediaPlaceholderBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Footnote -> FootnoteBlock(block, fontTier, searchHighlight, onLinkActivated)
        MarkdownBlockKind.Details -> DetailsBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.HtmlFallback -> SafeFallbackBlock(block, fontTier, searchHighlight)
        else -> MarkdownText(
            block = block,
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
            searchHighlight = searchHighlight,
            onLinkActivated = onLinkActivated,
        )
    }
}

@Composable
private fun MarkdownText(
    block: MarkdownRenderBlock,
    style: TextStyle,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    MarkdownStyledText(
        plainText = block.plainText,
        inlineSpans = block.inlineSpans,
        style = style,
        searchHighlight = searchHighlight,
        onLinkActivated = onLinkActivated,
    )
}

@Composable
private fun MarkdownStyledText(
    plainText: String,
    inlineSpans: List<MarkdownInlineSpan>,
    style: TextStyle,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
    color: Color = Color.Unspecified,
    fontWeight: FontWeight? = null,
    modifier: Modifier = Modifier,
) {
    val palette = rememberAnnotatedPalette()
    val annotated = remember(plainText, inlineSpans, palette, searchHighlight) {
        toAnnotatedString(
            plainText = plainText,
            inlineSpans = inlineSpans,
            palette = palette,
            searchHighlight = searchHighlight,
        )
    }
    val hasLinks = remember(annotated) {
        annotated.getStringAnnotations(FASTMD_LINK_ANNOTATION_TAG, 0, annotated.length).isNotEmpty()
    }
    var layoutResult by remember(annotated) { mutableStateOf<TextLayoutResult?>(null) }
    val tapModifier = if (hasLinks) {
        modifier.pointerInput(annotated, onLinkActivated) {
            detectTapGestures { offset ->
                val layout = layoutResult ?: return@detectTapGestures
                val charIndex = layout.getOffsetForPosition(offset)
                val target = annotated
                    .getStringAnnotations(FASTMD_LINK_ANNOTATION_TAG, charIndex, charIndex)
                    .firstOrNull()
                    ?.item
                if (target != null) {
                    onLinkActivated(target)
                }
            }
        }
    } else {
        modifier
    }

    Text(
        modifier = tapModifier,
        text = annotated,
        style = style,
        color = color,
        fontWeight = fontWeight,
        onTextLayout = { layoutResult = it },
    )
}

@Composable
private fun BlockquoteBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    val semanticColors = LocalFastMdSemanticColors.current
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            var lineStartOffset = 0
            block.plainText.lines().forEach { rawLine ->
                if (rawLine.isBlank()) {
                    lineStartOffset += rawLine.length + 1
                    return@forEach
                }
                val quoteLine = rawLine.toQuoteLine()
                val textStartOffset = lineStartOffset + rawLine.indexOf(quoteLine.text).coerceAtLeast(0)
                val lineSpans = block.inlineSpans.sliceFor(textStartOffset, textStartOffset + quoteLine.text.length)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    repeat(quoteLine.depth) {
                        Surface(
                            modifier = Modifier
                                .width(3.dp)
                                .heightIn(min = 18.dp),
                            color = semanticColors.quoteBorder,
                        ) {}
                    }
                    MarkdownStyledText(
                        plainText = quoteLine.text,
                        inlineSpans = lineSpans,
                        style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
                        searchHighlight = searchHighlight?.sliceFor(block.plainText, textStartOffset),
                        onLinkActivated = onLinkActivated,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                lineStartOffset += rawLine.length + 1
            }
        }
    }
}

@Composable
private fun ListBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        block.plainText.toListItems(block.kind).forEach { item ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = (item.depth * 16).dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (item.checked != null) {
                    Checkbox(
                        checked = item.checked,
                        onCheckedChange = null,
                        modifier = Modifier.width(32.dp),
                    )
                } else {
                    Text(
                        modifier = Modifier.widthIn(min = 24.dp),
                        text = item.marker,
                        style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                MarkdownStyledText(
                    plainText = item.text,
                    inlineSpans = block.inlineSpans.sliceFor(item.textStartOffset, item.textEndOffsetExclusive),
                    style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
                    searchHighlight = searchHighlight?.sliceFor(block.plainText, item.textStartOffset),
                    onLinkActivated = onLinkActivated,
                )
            }
        }
    }
}

@Composable
private fun TableBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    val rows = remember(block.plainText) { block.plainText.toTableRows() }
    if (rows.isEmpty()) {
        SafeFallbackBlock(block, fontTier, searchHighlight)
        return
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
    ) {
        Column(
            modifier = Modifier
                .horizontalScroll(rememberScrollState())
                .padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            rows.forEachIndexed { rowIndex, row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { cell ->
                        val parsedCell = remember(cell) { MarkdownInlineParser.parse(cell) }
                        MarkdownStyledText(
                            modifier = Modifier
                                .widthIn(min = 96.dp, max = 220.dp)
                                .padding(vertical = 4.dp),
                            plainText = parsedCell.plainText,
                            inlineSpans = parsedCell.spans,
                            style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                            searchHighlight = searchHighlight,
                            onLinkActivated = onLinkActivated,
                            fontWeight = if (rowIndex == 0) FontWeight.SemiBold else null,
                        )
                    }
                }
                if (rowIndex == 0) {
                    HorizontalDivider()
                }
            }
        }
    }
}

@Composable
private fun CodeLikeBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
) {
    val clipboardManager = LocalClipboardManager.current
    val semanticColors = LocalFastMdSemanticColors.current
    val palette = rememberAnnotatedPalette()
    val label = when (block.kind) {
        MarkdownBlockKind.MathBlock -> "Math source"
        else -> block.attributes["language"]?.takeIf { it.isNotBlank() } ?: "Code"
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 2.dp,
        shape = MaterialTheme.shapes.small,
        color = semanticColors.codeBackground,
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(onClick = { clipboardManager.setText(AnnotatedString(block.plainText)) }) {
                    Text(text = "Copy")
                }
            }
            Box(modifier = Modifier.horizontalScroll(rememberScrollState())) {
                Text(
                    text = toAnnotatedString(block.plainText, emptyList(), palette, searchHighlight),
                    style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, code = true),
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
    }
}

@Composable
private fun ImageBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    val context = LocalContext.current
    val source = block.attributes["src"].orEmpty()
    val alt = block.attributes["alt"] ?: block.plainText
    val sourceKind = block.attributes["sourceKind"].orEmpty()
    val documentBaseUri = block.attributes["documentBaseUri"].orEmpty()
    val palette = rememberAnnotatedPalette()
    val resolvedSource = remember(source, sourceKind, documentBaseUri) {
        resolveLocalImageSource(source, sourceKind, documentBaseUri)
    }
    val bitmap by produceState<Bitmap?>(initialValue = null, key1 = resolvedSource, key2 = context) {
        value = resolvedSource?.let { src ->
            withContext(Dispatchers.IO) { decodeBoundedBitmap(context, src) }
        }
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val decodedBitmap = bitmap
            if (decodedBitmap != null) {
                Image(
                    bitmap = decodedBitmap.asImageBitmap(),
                    contentDescription = alt.ifBlank { "Markdown image" },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 320.dp),
                    contentScale = ContentScale.Fit,
                )
            } else {
                Text(
                    text = when (sourceKind) {
                        "remote" -> "Remote image"
                        "relative" -> "Local image reference"
                        else -> "Image"
                    },
                    style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    text = toAnnotatedString(
                        plainText = alt.ifBlank { source.ifBlank { "Image source unavailable" } },
                        inlineSpans = emptyList(),
                        palette = palette,
                        searchHighlight = searchHighlight,
                    ),
                    style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
                )
            }
            if (source.isNotBlank()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                ) {
                    Text(
                        text = when {
                            sourceKind == "remote" -> "Remote images are not fetched automatically."
                            resolvedSource != null && resolvedSource != source -> resolvedSource
                            else -> source
                        },
                        style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, code = sourceKind != "remote"),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        fontFamily = if (sourceKind == "remote") null else FontFamily.Monospace,
                    )
                }
            }
            if (sourceKind == "remote" && source.isNotBlank()) {
                OutlinedButton(onClick = { onLinkActivated(source) }) {
                    Text(text = "Open")
                }
            }
        }
    }
}

@Composable
private fun MediaPlaceholderBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
) {
    val palette = rememberAnnotatedPalette()
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = block.attributes["label"] ?: "Media",
                style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                text = toAnnotatedString("Media playback is represented as a safe placeholder.", emptyList(), palette, searchHighlight),
                style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
            )
            block.attributes["src"]?.takeIf { it.isNotBlank() }?.let { source ->
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                ) {
                    Text(
                        text = source,
                        style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, code = true),
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun FootnoteBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
    onLinkActivated: (String) -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.secondaryContainer,
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = block.attributes["label"]?.let { "Footnote $it" } ?: "Footnote",
                style = MaterialTheme.typography.labelMedium.withFontTier(fontTier, scale = 0.82f),
                color = MaterialTheme.colorScheme.onSecondaryContainer,
            )
            MarkdownStyledText(
                plainText = block.plainText,
                inlineSpans = block.inlineSpans,
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                searchHighlight = searchHighlight,
                onLinkActivated = onLinkActivated,
                color = MaterialTheme.colorScheme.onSecondaryContainer,
            )
        }
    }
}

@Composable
private fun DetailsBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
) {
    var expanded by remember(block.id) { mutableStateOf(block.attributes["open"].toBoolean()) }
    val palette = rememberAnnotatedPalette()
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 1.dp,
        shape = MaterialTheme.shapes.small,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedButton(onClick = { expanded = !expanded }) {
                Text(text = block.attributes["summary"] ?: "Details")
            }
            if (expanded) {
                Text(
                    text = toAnnotatedString(block.plainText.ifBlank { "No details content." }, emptyList(), palette, searchHighlight),
                    style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
                )
            }
        }
    }
}

@Composable
private fun SafeFallbackBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
) {
    val palette = rememberAnnotatedPalette()
    Surface(
        modifier = Modifier.fillMaxWidth(),
        tonalElevation = 2.dp,
        shape = MaterialTheme.shapes.small,
    ) {
        Text(
            modifier = Modifier.padding(10.dp),
            text = toAnnotatedString(block.plainText, emptyList(), palette, searchHighlight),
            style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
        )
    }
}
