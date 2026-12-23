import CryptoKit
import Foundation

public enum IOSClassifiedReaderLink: Equatable, Sendable {
    case anchor(fragment: String)
    case external(href: String)
    case nestedMarkdown(rawHref: String, parts: [String], fragment: String)
    case blocked
}

public enum IOSLinkResolutionError: Error, Equatable, Sendable {
    case outsideGrantedFolder
}

public enum IOSReaderLinkClassifier {
    private static let maxRawBytes = 4096
    private static let maxSegments = 128

    public static func classify(_ raw: String) -> IOSClassifiedReaderLink {
        guard !raw.isEmpty,
              raw == raw.trimmingCharacters(in: .whitespacesAndNewlines),
              !containsUnsafeScalar(raw),
              raw.utf8.count <= maxRawBytes else {
            return .blocked
        }

        if raw.lowercased().hasPrefix("https://") {
            return classifyExternalHTTPS(raw)
        }
        if hasSchemePrefix(raw) || raw.hasPrefix("//") {
            return .blocked
        }

        let hashIndex = raw.firstIndex(of: "#")
        let rawFragment = hashIndex.map { String(raw[raw.index(after: $0)...]) } ?? ""
        guard let decodedFragment = decodePercentStrictUTF8(rawFragment)?.precomposedStringWithCanonicalMapping,
              !containsUnsafeScalar(decodedFragment) else {
            return .blocked
        }
        if hashIndex == raw.startIndex {
            return .anchor(fragment: decodedFragment)
        }

        let pathPart = hashIndex.map { String(raw[..<$0]) } ?? raw
        guard !pathPart.contains("?"), !pathPart.hasPrefix("/") else {
            return .blocked
        }
        let segments = pathPart.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !segments.isEmpty, segments.count <= maxSegments else {
            return .blocked
        }

        var parts: [String] = []
        parts.reserveCapacity(segments.count)
        for segment in segments {
            guard let decoded = decodePercentStrictUTF8(segment)?.precomposedStringWithCanonicalMapping else {
                return .blocked
            }
            if decoded == "." || decoded == ".." {
                guard segment == decoded else { return .blocked }
            } else {
                guard !decoded.isEmpty,
                      !containsUnsafeScalar(decoded),
                      !containsForbiddenSegmentChar(decoded),
                      !decoded.hasSuffix("."),
                      !decoded.hasSuffix(" "),
                      !isReservedDeviceName(decoded) else {
                    return .blocked
                }
            }
            parts.append(decoded)
        }

        guard let leaf = parts.last, leaf.lowercased().hasSuffix(".md") else {
            return .blocked
        }
        return .nestedMarkdown(rawHref: raw, parts: parts, fragment: decodedFragment)
    }

    public static func resolveSiblingPath(base: [String], parts: [String]) throws -> [String] {
        var resolved = Array(base.dropLast())
        for part in parts {
            if part == ".." {
                guard !resolved.isEmpty else {
                    throw IOSLinkResolutionError.outsideGrantedFolder
                }
                resolved.removeLast()
            } else if part != "." {
                resolved.append(part)
            }
        }
        guard !resolved.isEmpty else {
            throw IOSLinkResolutionError.outsideGrantedFolder
        }
        return resolved
    }

    public static func hasCredentialsInURL(_ raw: String) -> Bool {
        guard let components = URLComponents(string: raw) else { return false }
        return (components.user?.isEmpty == false) || (components.password?.isEmpty == false)
    }

    public static func slugifyHeading(_ text: String) -> String {
        let normalized = text.precomposedStringWithCanonicalMapping.lowercased()
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var out = ""
        var lastHyphen = false
        for scalar in normalized.unicodeScalars {
            if CharacterSet.whitespacesAndNewlines.contains(scalar) || scalar == "-" {
                if !out.isEmpty && !lastHyphen {
                    out.append("-")
                    lastHyphen = true
                }
            } else if scalar == "_"
                || CharacterSet.alphanumerics.contains(scalar)
                || CharacterSet.nonBaseCharacters.contains(scalar) {
                out.unicodeScalars.append(scalar)
                lastHyphen = false
            }
        }
        let trimmed = out.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return trimmed.isEmpty ? "section" : trimmed
    }

    public static func resolveAnchorBlockIndex(
        in blocks: [NativeMarkdownBlockPresentation],
        fragment: String
    ) -> Int? {
        let target = fragment.precomposedStringWithCanonicalMapping.lowercased()
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty else { return nil }
        var counts: [String: Int] = [:]
        for (idx, block) in blocks.enumerated() {
            if block.role == .heading {
                let base = slugifyHeading(block.plainText)
                let count = (counts[base] ?? 0) + 1
                counts[base] = count
                let slug = count == 1 ? base : "\(base)-\(count)"
                if slug == target {
                    return idx
                }
            }
        }
        return nil
    }

    private static func classifyExternalHTTPS(_ raw: String) -> IOSClassifiedReaderLink {
        guard let components = URLComponents(string: raw),
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil,
              let url = components.url else {
            return .blocked
        }
        return .external(href: url.absoluteString)
    }

    private static func hasSchemePrefix(_ raw: String) -> Bool {
        guard let colon = raw.firstIndex(of: ":"), colon > raw.startIndex else { return false }
        let prefix = raw[..<colon]
        guard let first = prefix.unicodeScalars.first, CharacterSet.letters.contains(first) else {
            return false
        }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "+-."))
        return prefix.unicodeScalars.allSatisfy { allowed.contains($0) }
    }

    private static func containsUnsafeScalar(_ text: String) -> Bool {
        text.unicodeScalars.contains { scalar in
            let v = scalar.value
            return v <= 0x1F || (v >= 0x7F && v <= 0x9F) || v == 0x5C // backslash
        }
    }

    private static func containsForbiddenSegmentChar(_ segment: String) -> Bool {
        let forbidden = CharacterSet(charactersIn: "/:?#%\"<>|*")
        return segment.unicodeScalars.contains { forbidden.contains($0) }
    }

    private static func isReservedDeviceName(_ segment: String) -> Bool {
        let lower = segment.lowercased()
        let stem = lower.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? lower
        switch stem {
        case "con", "nul", "prn", "aux",
             "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
             "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9":
            return true
        default:
            return false
        }
    }

    private static func decodePercentStrictUTF8(_ input: String) -> String? {
        guard input.contains("%") else { return input }
        var bytes: [UInt8] = []
        bytes.reserveCapacity(input.utf8.count)
        let scalars = Array(input.unicodeScalars)
        var i = 0
        while i < scalars.count {
            if scalars[i] == "%" {
                guard i + 2 < scalars.count,
                      let hi = hexVal(scalars[i + 1]),
                      let lo = hexVal(scalars[i + 2]) else {
                    return nil
                }
                bytes.append((hi << 4) | lo)
                i += 3
            } else {
                bytes.append(contentsOf: String(scalars[i]).utf8)
                i += 1
            }
        }
        return String(bytes: bytes, encoding: .utf8)
    }

    private static func hexVal(_ scalar: UnicodeScalar) -> UInt8? {
        switch scalar.value {
        case 0x30...0x39: return UInt8(scalar.value - 0x30)
        case 0x41...0x46: return UInt8(scalar.value - 0x41 + 10)
        case 0x61...0x66: return UInt8(scalar.value - 0x61 + 10)
        default: return nil
        }
    }
}

public struct IOSHighlightedInlineSegment: Equatable, Sendable {
    public let text: String
    public let styles: NativeMarkdownInlineStyle
    public let linkDecision: MobileLinkPolicyDecision?
    public let isSearchMatch: Bool

    public init(
        text: String,
        styles: NativeMarkdownInlineStyle,
        linkDecision: MobileLinkPolicyDecision?,
        isSearchMatch: Bool
    ) {
        self.text = text
        self.styles = styles
        self.linkDecision = linkDecision
        self.isSearchMatch = isSearchMatch
    }
}

/// Intersects inline runs with search highlight ranges so relative `.md` links and styles
/// remain intact and tappable while search highlights are active.
public enum IOSInlineHighlightPlanner {
    public static func segments(
        runs: [NativeMarkdownInlineRun],
        searchRanges: [IOSReaderSearchTextRange]
    ) -> [IOSHighlightedInlineSegment] {
        guard !runs.isEmpty else { return [] }
        let sortedRanges = searchRanges
            .filter { $0.lengthUTF16 > 0 }
            .sorted { $0.startUTF16Offset < $1.startUTF16Offset }
        guard !sortedRanges.isEmpty else {
            return runs.map {
                IOSHighlightedInlineSegment(
                    text: $0.text,
                    styles: $0.styles,
                    linkDecision: $0.linkDecision,
                    isSearchMatch: false
                )
            }
        }

        var output: [IOSHighlightedInlineSegment] = []
        var globalUTF16Offset = 0

        for run in runs {
            let nsText = run.text as NSString
            let runLen = nsText.length
            guard runLen > 0 else { continue }
            let runStart = globalUTF16Offset
            let runEnd = runStart + runLen
            var localCursor = 0

            for range in sortedRanges {
                if range.endUTF16Offset <= runStart { continue }
                if range.startUTF16Offset >= runEnd { break }

                let overlapStart = max(range.startUTF16Offset, runStart) - runStart
                let overlapEnd = min(range.endUTF16Offset, runEnd) - runStart
                if overlapStart > localCursor {
                    let prefix = nsText.substring(with: NSRange(location: localCursor, length: overlapStart - localCursor))
                    output.append(IOSHighlightedInlineSegment(text: prefix, styles: run.styles, linkDecision: run.linkDecision, isSearchMatch: false))
                }
                if overlapEnd > overlapStart {
                    let matched = nsText.substring(with: NSRange(location: overlapStart, length: overlapEnd - overlapStart))
                    output.append(IOSHighlightedInlineSegment(text: matched, styles: run.styles, linkDecision: run.linkDecision, isSearchMatch: true))
                }
                localCursor = max(localCursor, overlapEnd)
            }

            if localCursor < runLen {
                let tail = nsText.substring(with: NSRange(location: localCursor, length: runLen - localCursor))
                output.append(IOSHighlightedInlineSegment(text: tail, styles: run.styles, linkDecision: run.linkDecision, isSearchMatch: false))
            }
            globalUTF16Offset = runEnd
        }

        return output
    }
}

public enum IOSSaveCopyFilenamePolicy {
    public static let maxStemUTF8Bytes = 100
    public static let maxCopyBytes = 32 * 1024 * 1024
    public static let ticketTTLSeconds: TimeInterval = 60
    public static let defaultMediaType = "text/html"
    public static let defaultExtension = ".html"

    private static let knownExtensions = [".markdown", ".mdown", ".mkd", ".md", ".html", ".htm", ".pdf"]

    public static func normalizeFilename(
        displayName: String?,
        extension ext: String = defaultExtension
    ) -> String {
        let cleanExt: String
        if ext.isEmpty {
            cleanExt = defaultExtension
        } else if ext.hasPrefix(".") {
            cleanExt = ext.lowercased()
        } else {
            cleanExt = ".\(ext.lowercased())"
        }

        let raw = displayName ?? ""
        let leaf = raw.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? raw
        var stem = leaf.precomposedStringWithCanonicalMapping
        for known in knownExtensions {
            if stem.lowercased().hasSuffix(known) {
                stem = String(stem.dropLast(known.count))
                break
            }
        }

        var filtered = ""
        for scalar in stem.unicodeScalars where !isForbiddenFilenameScalar(scalar) {
            filtered.unicodeScalars.append(scalar)
        }
        filtered = trimTrailingDotsAndSpaces(filtered.trimmingCharacters(in: .whitespacesAndNewlines))
        let bounded = truncateUTF8AtScalarBoundary(filtered, maxBytes: maxStemUTF8Bytes)
        let cleaned = trimTrailingDotsAndSpaces(bounded.trimmingCharacters(in: .whitespacesAndNewlines))

        let finalStem = (cleaned.isEmpty || isReservedDeviceName(cleaned)) ? "document" : cleaned
        return "\(finalStem)\(cleanExt)"
    }

    public static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func isSameTargetAsSource(destinationURL: URL, sourceURL: URL?) -> Bool {
        guard let sourceURL else { return false }
        return destinationURL.standardizedFileURL == sourceURL.standardizedFileURL
    }

    /// Formats a clear, user-readable destination label (folder + filename) from an exported file URL.
    public static func formatSavedLocation(destinationURL: URL?, fallbackName: String) -> String {
        guard let url = destinationURL else { return fallbackName }
        let file = url.lastPathComponent.isEmpty ? fallbackName : url.lastPathComponent
        let parent = url.deletingLastPathComponent().lastPathComponent
        if !parent.isEmpty && parent != "/" && parent != file {
            return "\(parent)/\(file)"
        }
        return file
    }

    private static func isForbiddenFilenameScalar(_ scalar: UnicodeScalar) -> Bool {
        let v = scalar.value
        if v <= 0x1F || (v >= 0x7F && v <= 0x9F) { return true }
        if scalar == "/" || scalar == "\\" || scalar == ":" || scalar == "*"
            || scalar == "?" || scalar == "\"" || scalar == "<" || scalar == ">" || scalar == "|" {
            return true
        }
        return v == 0x061C || v == 0x200E || v == 0x200F
            || (v >= 0x202A && v <= 0x202E)
            || (v >= 0x2066 && v <= 0x2069)
    }

    private static func trimTrailingDotsAndSpaces(_ s: String) -> String {
        var result = s
        while let last = result.last, last == "." || last == " " {
            result.removeLast()
        }
        return result
    }

    private static func truncateUTF8AtScalarBoundary(_ s: String, maxBytes: Int) -> String {
        var out = ""
        var used = 0
        for scalar in s.unicodeScalars {
            let cost = String(scalar).utf8.count
            if used + cost > maxBytes { break }
            out.unicodeScalars.append(scalar)
            used += cost
        }
        return out
    }

    private static func isReservedDeviceName(_ stem: String) -> Bool {
        let lower = stem.lowercased()
        let base = lower.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? lower
        switch base {
        case "con", "nul", "prn", "aux",
             "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
             "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9":
            return true
        default:
            return false
        }
    }
}

public struct IOSSaveCopyTicket: Equatable, Sendable {
    public let ticketId: UUID
    public let documentKey: String
    public let revision: String
    public let suggestedName: String
    public let mediaType: String
    public let data: Data
    public let sha256: String
    public let createdAt: Date
    public let expiresAt: Date
}

public enum IOSSaveCopyTicketResult: Equatable, Sendable {
    case valid(IOSSaveCopyTicket)
    case rejected(String)
}

public final class IOSSaveCopyTicketStore {
    private var pending: [UUID: IOSSaveCopyTicket] = [:]
    private let now: () -> Date

    public init(now: @escaping () -> Date = Date.init) {
        self.now = now
    }

    public func stage(
        displayName: String?,
        data: Data,
        documentKey: String,
        revision: String,
        mediaType: String = IOSSaveCopyFilenamePolicy.defaultMediaType,
        extension ext: String = IOSSaveCopyFilenamePolicy.defaultExtension
    ) -> IOSSaveCopyTicketResult {
        guard !documentKey.isEmpty, !revision.isEmpty else {
            return .rejected("Missing active document revision.")
        }
        guard data.count <= IOSSaveCopyFilenamePolicy.maxCopyBytes else {
            return .rejected("Copy exceeds 32 MiB limit.")
        }
        let created = now()
        let ticket = IOSSaveCopyTicket(
            ticketId: UUID(),
            documentKey: documentKey,
            revision: revision,
            suggestedName: IOSSaveCopyFilenamePolicy.normalizeFilename(displayName: displayName, extension: ext),
            mediaType: mediaType,
            data: data,
            sha256: IOSSaveCopyFilenamePolicy.sha256Hex(data),
            createdAt: created,
            expiresAt: created.addingTimeInterval(IOSSaveCopyFilenamePolicy.ticketTTLSeconds)
        )
        pending[ticket.ticketId] = ticket
        return .valid(ticket)
    }

    public func consume(
        ticketId: UUID,
        activeDocumentKey: String?,
        activeRevision: String?
    ) -> IOSSaveCopyTicketResult {
        guard let ticket = pending.removeValue(forKey: ticketId) else {
            return .rejected("Copy ticket is missing or already consumed.")
        }
        if now() > ticket.expiresAt {
            return .rejected("Copy ticket expired.")
        }
        guard activeDocumentKey == ticket.documentKey, activeRevision == ticket.revision else {
            return .rejected("Document changed before copy completed.")
        }
        guard IOSSaveCopyFilenamePolicy.sha256Hex(ticket.data) == ticket.sha256 else {
            return .rejected("Copy digest verification failed.")
        }
        return .valid(ticket)
    }

    public func invalidate(documentKey: String) {
        pending = pending.filter { $0.value.documentKey != documentKey }
    }

    public func clear() {
        pending.removeAll()
    }
}

public enum IOSNeutralCopyHtmlRenderer {
    public static func renderDocumentHTML(title: String, markdownSource: String) -> Data {
        let safeTitle = escapeHTML(title)
        let safeBody = escapeHTML(markdownSource)
        let html = """
        <!doctype html>
        <html lang="und">
        <head>
        <meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>\(safeTitle)</title>
        <style>body{font-family:-apple-system,system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff;}pre{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace;background:#f5f5f5;padding:1rem;border:1px solid #d4d4d4;border-radius:6px;}</style>
        </head>
        <body>
        <main><article><h1>\(safeTitle)</h1><pre>\(safeBody)</pre></article></main>
        </body>
        </html>
        """
        return Data(html.utf8)
    }

    private static func escapeHTML(_ text: String) -> String {
        var out = ""
        out.reserveCapacity(text.count)
        for ch in text {
            switch ch {
            case "&": out.append("&amp;")
            case "<": out.append("&lt;")
            case ">": out.append("&gt;")
            case "\"": out.append("&quot;")
            case "'": out.append("&#39;")
            default: out.append(ch)
            }
        }
        return out
    }
}

/// Manages a protected per-job temporary file for neutral Save Copy / Share Copy sheets,
/// guaranteeing cleanup on explicit completion, cancellation, or deallocation.
public final class IOSSaveCopyTempFile {
    public let fileURL: URL
    public let jobDirectoryURL: URL
    public let suggestedName: String
    private var isCleanedUp = false

    public init(ticket: IOSSaveCopyTicket, baseTemporaryDirectory: URL = FileManager.default.temporaryDirectory) throws {
        let rootDir = baseTemporaryDirectory.appendingPathComponent("fastmd-save-copy", isDirectory: true)
        let jobDir = rootDir.appendingPathComponent(ticket.ticketId.uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: jobDir, withIntermediateDirectories: true)
        let targetURL = jobDir.appendingPathComponent(ticket.suggestedName)
        #if os(iOS)
        try ticket.data.write(to: targetURL, options: [.atomic, .completeFileProtection])
        #else
        try ticket.data.write(to: targetURL, options: [.atomic])
        #endif
        self.jobDirectoryURL = jobDir
        self.fileURL = targetURL
        self.suggestedName = ticket.suggestedName
    }

    public func cleanup() {
        guard !isCleanedUp else { return }
        isCleanedUp = true
        try? FileManager.default.removeItem(at: jobDirectoryURL)
    }

    deinit {
        cleanup()
    }
}
