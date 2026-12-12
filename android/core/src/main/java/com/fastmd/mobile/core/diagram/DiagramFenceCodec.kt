package com.fastmd.mobile.core.diagram

enum class DiagramFenceLang(
    val wireValue: String,
) {
    Mermaid("mermaid"),
    Mallard("mallard");

    companion object {
        fun fromWire(value: String): DiagramFenceLang? =
            when (value) {
                "mermaid" -> Mermaid
                "mallard" -> Mallard
                else -> null
            }
    }
}

data class ExtractedDiagramFence(
    val index: Int,
    val lang: DiagramFenceLang,
    val startLine: Int,
    val endLine: Int,
    val source: String,
) {
    init {
        require(index >= 0) { "Fence index cannot be negative." }
        require(startLine >= 1) { "Fence startLine is one-based." }
        require(endLine >= startLine) { "Fence endLine cannot precede startLine." }
    }
}

data class DiagramFenceMetadataSplit(
    val frontmatterText: String?,
    val mallardBlock: String?,
    val bodySource: String,
) {
    val hasMallardMetadata: Boolean
        get() = mallardBlock != null
}

class DiagramFenceEditException(
    val kind: Kind,
    message: String,
) : IllegalArgumentException(message) {
    enum class Kind {
        InvalidLineRange,
        OutOfBounds,
    }
}

object DiagramFenceCodec {
    fun extractDiagramFences(markdown: String): List<ExtractedDiagramFence> {
        val lines = markdown.split('\n')
        val out = mutableListOf<ExtractedDiagramFence>()
        var i = 0

        while (i < lines.size) {
            val line = lines[i].removeSuffix("\r")
            val first = line.firstOrNull()
            if (first != '`' && first != '~') {
                i += 1
                continue
            }
            val marker = line.takeWhile { it == first }
            if (marker.length < 3) {
                i += 1
                continue
            }
            val rawInfo = line.drop(marker.length)
            if (first == '`' && rawInfo.contains('`')) {
                i += 1
                continue
            }
            val info = rawInfo.trim()
            var j = i + 1
            while (j < lines.size) {
                val trimmed = lines[j].removeSuffix("\r").trim()
                if (trimmed.startsWith(marker) && trimmed.all { it == first }) {
                    break
                }
                j += 1
            }

            val lang = DiagramFenceLang.fromWire(info)
            if (lang != null) {
                val bodyLines = if (j > i + 1) {
                    lines.subList(i + 1, j).map { it.removeSuffix("\r") }
                } else {
                    emptyList()
                }
                out += ExtractedDiagramFence(
                    index = out.size,
                    lang = lang,
                    startLine = i + 1,
                    endLine = j + 1,
                    source = bodyLines.joinToString("\n"),
                )
            }
            i = j + 1
        }

        return out
    }

    fun splitFrontmatter(fenceSource: String): DiagramFenceMetadataSplit {
        val lines = fenceSource.split('\n')
        if (lines.size < 3 || lines[0].trim() != "---") {
            return DiagramFenceMetadataSplit(
                frontmatterText = null,
                mallardBlock = null,
                bodySource = fenceSource,
            )
        }
        val closeIdx = (1 until lines.size).firstOrNull { lines[it].trim() == "---" }
            ?: return DiagramFenceMetadataSplit(
                frontmatterText = null,
                mallardBlock = null,
                bodySource = fenceSource,
            )

        val frontmatterLines = lines.subList(0, closeIdx + 1)
        val bodyLines = if (closeIdx + 1 < lines.size) lines.subList(closeIdx + 1, lines.size) else emptyList()
        val innerLines = lines.subList(1, closeIdx)
        return DiagramFenceMetadataSplit(
            frontmatterText = frontmatterLines.joinToString("\n"),
            mallardBlock = extractMallardBlock(innerLines),
            bodySource = bodyLines.joinToString("\n"),
        )
    }

    fun preservingMallardMetadata(
        originalFenceSource: String,
        replacingBodyWith: String,
    ): String {
        val split = splitFrontmatter(originalFenceSource)
        val frontmatter = split.frontmatterText ?: return replacingBodyWith
        return if (replacingBodyWith.isEmpty()) {
            "$frontmatter\n"
        } else {
            "$frontmatter\n$replacingBodyWith"
        }
    }

    fun applyDocumentEdit(
        startLine: Int,
        endLine: Int,
        replacementLines: List<String>,
        markdown: String,
    ): String {
        if (startLine < 1 || endLine < startLine) {
            throw DiagramFenceEditException(
                DiagramFenceEditException.Kind.InvalidLineRange,
                "Invalid half-open 1-based line range [$startLine, $endLine).",
            )
        }
        val lines = markdown.split('\n').toMutableList()
        val startIdx = startLine - 1
        val endIdx = endLine - 1
        if (startIdx > lines.size || endIdx > lines.size) {
            throw DiagramFenceEditException(
                DiagramFenceEditException.Kind.OutOfBounds,
                "Line range [$startLine, $endLine) exceeds document line count (${lines.size}).",
            )
        }
        lines.subList(startIdx, endIdx).clear()
        lines.addAll(startIdx, replacementLines)
        return lines.joinToString("\n")
    }

    private fun extractMallardBlock(innerLines: List<String>): String? {
        val start = innerLines.indexOfFirst { it == "mallard:" || it.startsWith("mallard: ") }
        if (start < 0) {
            return null
        }
        var end = start + 1
        while (end < innerLines.size) {
            val line = innerLines[end]
            if (line.isEmpty() || line[0] == ' ' || line[0] == '\t') {
                end += 1
            } else {
                break
            }
        }
        while (end > start + 1 && innerLines[end - 1].trim().isEmpty()) {
            end -= 1
        }
        return innerLines.subList(start, end).joinToString("\n")
    }
}
