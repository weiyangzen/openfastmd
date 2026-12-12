package com.fastmd.mobile.feature.reader

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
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
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.render.MarkdownBlockKind
import com.fastmd.mobile.core.render.MarkdownInlineSpan
import com.fastmd.mobile.core.render.MarkdownInlineStyle
import com.fastmd.mobile.core.render.MarkdownLinkDecision
import com.fastmd.mobile.core.render.MarkdownRenderBlock
import com.fastmd.mobile.core.theme.LocalFastMdSemanticColors
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class SearchHighlightSpec(
    val query: String,
    val activeResultIndex: Int?,
    val firstGlobalMatchIndex: Int,
) {
    fun sliceFor(
        parentText: String,
        startOffset: Int,
    ): SearchHighlightSpec =
        copy(
            firstGlobalMatchIndex = firstGlobalMatchIndex +
                ReaderSearchHighlightPlanner.matchCountBeforeOffset(parentText, query, startOffset),
        )
}

internal data class MarkdownAnnotatedPalette(
    val linkColor: Color,
    val blockedLinkColor: Color,
    val confirmLinkColor: Color,
    val codeBackgroundColor: Color,
    val markBackgroundColor: Color,
    val searchHighlightColor: Color,
    val activeSearchHighlightColor: Color,
)

@Composable
internal fun rememberAnnotatedPalette(): MarkdownAnnotatedPalette {
    val semanticColors = LocalFastMdSemanticColors.current
    val scheme = MaterialTheme.colorScheme
    return MarkdownAnnotatedPalette(
        linkColor = semanticColors.link,
        blockedLinkColor = semanticColors.danger,
        confirmLinkColor = scheme.tertiary,
        codeBackgroundColor = semanticColors.codeBackground,
        markBackgroundColor = scheme.secondaryContainer,
        searchHighlightColor = scheme.primaryContainer,
        activeSearchHighlightColor = scheme.tertiaryContainer,
    )
}

internal fun TextStyle.withFontTier(
    fontTier: FontTier,
    scale: Float = 1f,
    code: Boolean = false,
): TextStyle {
    val baseSp = if (code) fontTier.codeSp else fontTier.bodySp
    val scaledSp = baseSp * scale
    return copy(
        fontSize = scaledSp.sp,
        lineHeight = (scaledSp * fontTier.lineHeightMultiplier).sp,
    )
}

@Composable
internal fun MarkdownBlockPreview(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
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
            MarkdownText(block = block, style = style, searchHighlight = searchHighlight)
        }
        MarkdownBlockKind.HorizontalRule -> HorizontalDivider()
        MarkdownBlockKind.Blockquote -> BlockquoteBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.UnorderedList,
        MarkdownBlockKind.OrderedList,
        MarkdownBlockKind.TaskList,
        -> ListBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Table -> TableBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Mermaid -> DiagramBlockCard(block, fontTier, searchHighlight)
        MarkdownBlockKind.CodeFence,
        MarkdownBlockKind.MathBlock,
        -> CodeLikeBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Image -> ImageBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.VideoHtml -> MediaPlaceholderBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Footnote -> FootnoteBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.Details -> DetailsBlock(block, fontTier, searchHighlight)
        MarkdownBlockKind.HtmlFallback -> SafeFallbackBlock(block, fontTier, searchHighlight)
        else -> MarkdownText(
            block = block,
            style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
            searchHighlight = searchHighlight,
        )
    }
}

@Composable
private fun MarkdownText(
    block: MarkdownRenderBlock,
    style: TextStyle,
    searchHighlight: SearchHighlightSpec?,
) {
    MarkdownStyledText(
        plainText = block.plainText,
        inlineSpans = block.inlineSpans,
        style = style,
        searchHighlight = searchHighlight,
    )
}

@Composable
private fun MarkdownStyledText(
    plainText: String,
    inlineSpans: List<MarkdownInlineSpan>,
    style: TextStyle,
    searchHighlight: SearchHighlightSpec?,
) {
    val palette = rememberAnnotatedPalette()
    Text(
        text = toAnnotatedString(
            plainText = plainText,
            inlineSpans = inlineSpans,
            palette = palette,
            searchHighlight = searchHighlight,
        ),
        style = style,
    )
}

@Composable
private fun BlockquoteBlock(
    block: MarkdownRenderBlock,
    fontTier: FontTier,
    searchHighlight: SearchHighlightSpec?,
) {
    val semanticColors = LocalFastMdSemanticColors.current
    val palette = rememberAnnotatedPalette()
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
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    repeat(quoteLine.depth) {
                        Surface(
                            modifier = Modifier
                                .width(3.dp)
                                .heightIn(min = 18.dp),
                            color = semanticColors.quoteBorder,
                        ) {}
                    }
                    Text(
                        text = toAnnotatedString(
                            plainText = quoteLine.text,
                            inlineSpans = emptyList(),
                            palette = palette,
                            searchHighlight = searchHighlight?.sliceFor(block.plainText, textStartOffset),
                        ),
                        style = MaterialTheme.typography.bodyMedium.withFontTier(fontTier),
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
) {
    val rows = block.plainText.toTableRows()
    if (rows.isEmpty()) {
        SafeFallbackBlock(block, fontTier, searchHighlight)
        return
    }
    val palette = rememberAnnotatedPalette()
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
                        Text(
                            modifier = Modifier
                                .widthIn(min = 96.dp, max = 220.dp)
                                .padding(vertical = 4.dp),
                            text = toAnnotatedString(cell, emptyList(), palette, searchHighlight),
                            style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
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
) {
    val context = LocalContext.current
    val source = block.attributes["src"].orEmpty()
    val alt = block.attributes["alt"] ?: block.plainText
    val sourceKind = block.attributes["sourceKind"].orEmpty()
    val documentBaseUri = block.attributes["documentBaseUri"].orEmpty()
    val uriHandler = LocalUriHandler.current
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
                OutlinedButton(onClick = { uriHandler.openUri(source) }) {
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
) {
    val palette = rememberAnnotatedPalette()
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
            Text(
                text = toAnnotatedString(block.plainText, emptyList(), palette, searchHighlight),
                style = MaterialTheme.typography.bodySmall.withFontTier(fontTier, scale = 0.88f),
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

internal fun toAnnotatedString(
    plainText: String,
    inlineSpans: List<MarkdownInlineSpan>,
    palette: MarkdownAnnotatedPalette,
    searchHighlight: SearchHighlightSpec?,
): AnnotatedString {
    if (inlineSpans.isEmpty() && searchHighlight == null) {
        return AnnotatedString(plainText)
    }
    val builder = AnnotatedString.Builder(plainText)
    searchHighlight?.let { highlight ->
        var localMatchIndex = 0
        plainText.searchMatchRanges(highlight.query).forEach { range ->
            val globalMatchIndex = highlight.firstGlobalMatchIndex + localMatchIndex
            builder.addStyle(
                style = SpanStyle(
                    background = if (globalMatchIndex == highlight.activeResultIndex) {
                        palette.activeSearchHighlightColor
                    } else {
                        palette.searchHighlightColor
                    },
                ),
                start = range.first,
                end = range.last + 1,
            )
            localMatchIndex += 1
        }
    }
    inlineSpans.forEach { span ->
        val start = span.startOffset.coerceIn(0, plainText.length)
        val end = span.endOffsetExclusive.coerceIn(start, plainText.length)
        if (start == end) return@forEach
        if (span.styles.isNotEmpty()) {
            builder.addStyle(
                style = span.styles.toSpanStyle(palette.codeBackgroundColor, palette.markBackgroundColor),
                start = start,
                end = end,
            )
        }
        val linkTarget = span.linkTarget
        val linkDecision = span.linkDecision
        if (linkTarget != null && linkDecision != null) {
            val color = when (linkDecision) {
                MarkdownLinkDecision.Allowed -> palette.linkColor
                MarkdownLinkDecision.Confirm -> palette.confirmLinkColor
                MarkdownLinkDecision.Blocked -> palette.blockedLinkColor
            }
            builder.addStyle(SpanStyle(color = color, textDecoration = TextDecoration.Underline), start, end)
            builder.addStringAnnotation("fastmd-link-${linkDecision.name.lowercase()}", linkTarget, start, end)
        }
    }
    return builder.toAnnotatedString()
}

private data class QuoteLine(val depth: Int, val text: String)

private fun String.toQuoteLine(): QuoteLine {
    var remaining = trimStart()
    var depth = 1
    while (remaining.startsWith(">")) {
        depth += 1
        remaining = remaining.removePrefix(">").trimStart()
    }
    return QuoteLine(depth = depth.coerceAtMost(4), text = remaining)
}

private data class ListItem(
    val marker: String,
    val checked: Boolean?,
    val depth: Int,
    val text: String,
    val textStartOffset: Int,
    val textEndOffsetExclusive: Int,
)

private fun String.toListItems(kind: MarkdownBlockKind): List<ListItem> {
    val items = mutableListOf<ListItem>()
    var lineOffset = 0
    lines().forEach { line ->
        line.toListItem(kind, lineOffset)?.let { items += it }
        lineOffset += line.length + 1
    }
    return items
}

private fun String.toListItem(kind: MarkdownBlockKind, lineOffset: Int): ListItem? {
    val indent = takeWhile { it == ' ' }.length / 2
    TaskListRegex.find(this)?.let { task ->
        val content = task.groupValues[2]
        val start = lineOffset + task.range.last + 1 - content.length
        return ListItem("", task.groupValues[1].equals("x", ignoreCase = true), indent, content, start, start + content.length)
    }
    OrderedListRegex.find(this)?.let { ordered ->
        val content = ordered.groupValues[2]
        val start = lineOffset + ordered.range.last + 1 - content.length
        return ListItem("${ordered.groupValues[1]}.", null, indent, content, start, start + content.length)
    }
    UnorderedListRegex.find(this)?.let { unordered ->
        val content = unordered.groupValues[1]
        val start = lineOffset + unordered.range.last + 1 - content.length
        val marker = if (kind == MarkdownBlockKind.OrderedList) "1." else "*"
        return ListItem(marker, null, indent, content, start, start + content.length)
    }
    return null
}

private fun List<MarkdownInlineSpan>.sliceFor(startOffset: Int, endOffsetExclusive: Int): List<MarkdownInlineSpan> =
    mapNotNull { span ->
        val start = span.startOffset.coerceAtLeast(startOffset)
        val end = span.endOffsetExclusive.coerceAtMost(endOffsetExclusive)
        if (start >= end) null else span.copy(startOffset = start - startOffset, endOffsetExclusive = end - startOffset)
    }

private fun String.toTableRows(): List<List<String>> =
    lines()
        .filterNot { TableDividerRegex.matches(it.trim()) }
        .map { line -> line.trim().trim('|').split('|').map { it.trim() } }
        .filter { row -> row.any { it.isNotBlank() } }

private fun String.searchMatchRanges(query: String): List<IntRange> {
    val normalizedQuery = query.trim()
    if (isEmpty() || normalizedQuery.isBlank()) return emptyList()
    val ranges = mutableListOf<IntRange>()
    var index = 0
    while (index <= length - normalizedQuery.length) {
        if (regionMatches(index, normalizedQuery, 0, normalizedQuery.length, ignoreCase = true)) {
            ranges += index until index + normalizedQuery.length
            index += normalizedQuery.length
        } else {
            index += 1
        }
    }
    return ranges
}

private val TaskListRegex = Regex("""^\s*[-+*]\s+\[([ xX])]\s+(.+)$""")
private val OrderedListRegex = Regex("""^\s*(\d+)[.)]\s+(.+)$""")
private val UnorderedListRegex = Regex("""^\s*[-+*]\s+(.+)$""")
private val TableDividerRegex = Regex("""^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$""")

private fun Set<MarkdownInlineStyle>.toSpanStyle(codeBackgroundColor: Color, markBackgroundColor: Color): SpanStyle {
    val decorations = buildList {
        if (MarkdownInlineStyle.Strikethrough in this@toSpanStyle) add(TextDecoration.LineThrough)
    }
    return SpanStyle(
        fontWeight = if (MarkdownInlineStyle.Bold in this) FontWeight.Bold else null,
        fontStyle = if (MarkdownInlineStyle.Italic in this) FontStyle.Italic else null,
        fontFamily = if (MarkdownInlineStyle.InlineCode in this || MarkdownInlineStyle.Math in this) FontFamily.Monospace else null,
        background = when {
            MarkdownInlineStyle.InlineCode in this || MarkdownInlineStyle.Math in this -> codeBackgroundColor
            MarkdownInlineStyle.Highlight in this -> markBackgroundColor
            else -> Color.Unspecified
        },
        baselineShift = when {
            MarkdownInlineStyle.Subscript in this -> BaselineShift.Subscript
            MarkdownInlineStyle.Superscript in this -> BaselineShift.Superscript
            else -> null
        },
        textDecoration = decorations.takeIf { it.isNotEmpty() }?.let { TextDecoration.combine(it) },
    )
}

private fun decodeBoundedBitmap(context: Context, source: String, maxDimension: Int = 2048): Bitmap? {
    if (source.isBlank()) return null
    return try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        openImageStream(context, source)?.use { BitmapFactory.decodeStream(it, null, bounds) } ?: return null
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        val decode = BitmapFactory.Options().apply {
            inSampleSize = calculateInSampleSize(bounds.outWidth, bounds.outHeight, maxDimension)
        }
        openImageStream(context, source)?.use { BitmapFactory.decodeStream(it, null, decode) }
    } catch (_: SecurityException) {
        null
    } catch (_: java.io.IOException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }
}

private fun openImageStream(context: Context, source: String): java.io.InputStream? =
    when {
        source.startsWith("content://", ignoreCase = true) || source.startsWith("file://", ignoreCase = true) ->
            context.contentResolver.openInputStream(Uri.parse(source))
        source.startsWith("/") -> File(source).takeIf { it.isFile }?.inputStream()
        else -> null
    }

private fun resolveLocalImageSource(source: String, sourceKind: String, documentBaseUri: String): String? {
    if (source.isBlank() || sourceKind == "remote") return null
    if (source.startsWith("content://", ignoreCase = true) || source.startsWith("file://", ignoreCase = true) || source.startsWith("/")) {
        return source
    }
    if (sourceKind != "local" && sourceKind != "relative") return null
    val base = documentBaseUri.takeIf { it.isNotBlank() } ?: return null
    val baseFile = when {
        base.startsWith("file://", ignoreCase = true) -> Uri.parse(base).path?.let(::File)
        base.startsWith("/") -> File(base)
        else -> null
    } ?: return null
    val parent = baseFile.parentFile ?: return null
    return try {
        File(parent, source).canonicalFile.path
    } catch (_: java.io.IOException) {
        null
    }
}

private fun calculateInSampleSize(width: Int, height: Int, maxDimension: Int): Int {
    var sample = 1
    var sampledWidth = width
    var sampledHeight = height
    while (sampledWidth / 2 >= maxDimension || sampledHeight / 2 >= maxDimension) {
        sample *= 2
        sampledWidth /= 2
        sampledHeight /= 2
    }
    return sample
}
