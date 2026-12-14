package com.fastmd.mobile.feature.reader

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.sp
import com.fastmd.mobile.core.reader.FontTier
import com.fastmd.mobile.core.render.MarkdownBlockKind
import com.fastmd.mobile.core.render.MarkdownInlineSpan
import com.fastmd.mobile.core.render.MarkdownInlineStyle
import com.fastmd.mobile.core.render.MarkdownLinkDecision
import com.fastmd.mobile.core.theme.LocalFastMdSemanticColors
import java.io.File

internal const val FASTMD_LINK_ANNOTATION_TAG = "fastmd-link-target"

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
            builder.addStringAnnotation(FASTMD_LINK_ANNOTATION_TAG, linkTarget, start, end)
            builder.addStringAnnotation("fastmd-link-${linkDecision.name.lowercase()}", linkTarget, start, end)
        }
    }
    return builder.toAnnotatedString()
}

internal data class QuoteLine(val depth: Int, val text: String)

internal fun String.toQuoteLine(): QuoteLine {
    var remaining = trimStart()
    var depth = 1
    while (remaining.startsWith(">")) {
        depth += 1
        remaining = remaining.removePrefix(">").trimStart()
    }
    return QuoteLine(depth = depth.coerceAtMost(4), text = remaining)
}

internal data class ListItem(
    val marker: String,
    val checked: Boolean?,
    val depth: Int,
    val text: String,
    val textStartOffset: Int,
    val textEndOffsetExclusive: Int,
)

internal fun String.toListItems(kind: MarkdownBlockKind): List<ListItem> {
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

internal fun List<MarkdownInlineSpan>.sliceFor(
    startOffset: Int,
    endOffsetExclusive: Int,
): List<MarkdownInlineSpan> =
    mapNotNull { span ->
        val start = span.startOffset.coerceAtLeast(startOffset)
        val end = span.endOffsetExclusive.coerceAtMost(endOffsetExclusive)
        if (start >= end) null else span.copy(startOffset = start - startOffset, endOffsetExclusive = end - startOffset)
    }

internal fun String.toTableRows(): List<List<String>> =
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

private fun Set<MarkdownInlineStyle>.toSpanStyle(
    codeBackgroundColor: Color,
    markBackgroundColor: Color,
): SpanStyle {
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

internal fun decodeBoundedBitmap(context: Context, source: String, maxDimension: Int = 2048): Bitmap? {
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

internal fun resolveLocalImageSource(source: String, sourceKind: String, documentBaseUri: String): String? {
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
