import Foundation

public enum DiagramFenceLang: String, CaseIterable, Codable, Equatable, Sendable {
    case mermaid
    case mallard
}

public struct ExtractedDiagramFence: Equatable, Codable, Sendable {
    public let index: Int
    public let lang: DiagramFenceLang
    public let startLine: Int
    public let endLine: Int
    public let source: String

    public init(index: Int, lang: DiagramFenceLang, startLine: Int, endLine: Int, source: String) {
        self.index = index
        self.lang = lang
        self.startLine = startLine
        self.endLine = endLine
        self.source = source
    }
}

public struct DiagramFenceMetadataSplit: Equatable, Sendable {
    public let frontmatterText: String?
    public let mallardBlock: String?
    public let bodySource: String

    public var hasMallardMetadata: Bool {
        mallardBlock != nil
    }
}

public enum DiagramFenceEditError: Error, Equatable, Sendable {
    case invalidLineRange
    case outOfBounds
}

public enum DiagramFenceCodec {
    public static func extractDiagramFences(from markdown: String) -> [ExtractedDiagramFence] {
        let lines = markdown.components(separatedBy: "\n")
        var out: [ExtractedDiagramFence] = []
        var i = 0
        while i < lines.count {
            let line = lines[i]
            guard let first = line.first, first == "`" || first == "~" else {
                i += 1
                continue
            }
            let marker = String(line.prefix { $0 == first })
            guard marker.count >= 3 else {
                i += 1
                continue
            }
            let rawInfo = String(line.dropFirst(marker.count))
            if first == "`" && rawInfo.contains("`") {
                i += 1
                continue
            }
            let info = rawInfo.trimmingCharacters(in: .whitespacesAndNewlines)
            var j = i + 1
            while j < lines.count {
                let trimmed = lines[j].trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.hasPrefix(marker) && trimmed.allSatisfy({ $0 == first }) {
                    break
                }
                j += 1
            }
            if let lang = DiagramFenceLang(rawValue: info) {
                let bodyLines = j > i + 1 ? Array(lines[(i + 1)..<j]) : []
                out.append(ExtractedDiagramFence(
                    index: out.count,
                    lang: lang,
                    startLine: i + 1,
                    endLine: j + 1,
                    source: bodyLines.joined(separator: "\n")
                ))
            }
            i = j + 1
        }
        return out
    }

    public static func splitFrontmatter(in fenceSource: String) -> DiagramFenceMetadataSplit {
        let lines = fenceSource.components(separatedBy: "\n")
        guard lines.count >= 3, lines[0].trimmingCharacters(in: .whitespacesAndNewlines) == "---" else {
            return DiagramFenceMetadataSplit(frontmatterText: nil, mallardBlock: nil, bodySource: fenceSource)
        }
        guard let closeIdx = (1..<lines.count).first(where: { lines[$0].trimmingCharacters(in: .whitespacesAndNewlines) == "---" }) else {
            return DiagramFenceMetadataSplit(frontmatterText: nil, mallardBlock: nil, bodySource: fenceSource)
        }
        let fmLines = Array(lines[0...closeIdx])
        let bodyLines = closeIdx + 1 < lines.count ? Array(lines[(closeIdx + 1)...]) : []
        let innerLines = Array(lines[1..<closeIdx])
        let mallardBlock = extractMallardBlock(from: innerLines)
        return DiagramFenceMetadataSplit(
            frontmatterText: fmLines.joined(separator: "\n"),
            mallardBlock: mallardBlock,
            bodySource: bodyLines.joined(separator: "\n")
        )
    }

    public static func preservingMallardMetadata(in originalFenceSource: String, replacingBodyWith newBody: String) -> String {
        let split = splitFrontmatter(in: originalFenceSource)
        guard let frontmatter = split.frontmatterText else {
            return newBody
        }
        if newBody.isEmpty {
            return frontmatter + "\n"
        }
        return frontmatter + "\n" + newBody
    }

    public static func applyDocumentEdit(startLine: Int, endLine: Int, replacementLines: [String], to markdown: String) throws -> String {
        guard startLine >= 1, endLine >= startLine else {
            throw DiagramFenceEditError.invalidLineRange
        }
        var lines = markdown.components(separatedBy: "\n")
        let startIdx = startLine - 1
        let endIdx = endLine - 1
        guard startIdx <= lines.count, endIdx <= lines.count else {
            throw DiagramFenceEditError.outOfBounds
        }
        lines.replaceSubrange(startIdx..<endIdx, with: replacementLines)
        return lines.joined(separator: "\n")
    }

    public static func applyDocumentEdit(_ edit: WireDocumentEdit, to markdown: String) throws -> String {
        try applyDocumentEdit(startLine: edit.startLine, endLine: edit.endLine, replacementLines: edit.lines, to: markdown)
    }

    private static func extractMallardBlock(from innerLines: [String]) -> String? {
        guard let start = innerLines.firstIndex(where: { $0 == "mallard:" || $0.hasPrefix("mallard: ") }) else {
            return nil
        }
        var end = start + 1
        while end < innerLines.count {
            let line = innerLines[end]
            if line.isEmpty || line.first == " " || line.first == "\t" {
                end += 1
            } else {
                break
            }
        }
        while end > start + 1 && innerLines[end - 1].trimmingCharacters(in: .whitespaces).isEmpty {
            end -= 1
        }
        return innerLines[start..<end].joined(separator: "\n")
    }
}
