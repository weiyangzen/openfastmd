import CryptoKit
import FastMDMobileCore
import Foundation

public enum DocumentOpenTrigger: String, Codable, Equatable, Sendable {
    case explicitOpen = "explicit-open"
    case passiveSelection = "passive-selection"
    case passivePreview = "passive-preview"
}

public enum HistoryPanelPresentation: String, Codable, Equatable, Sendable {
    case collapsed
    case expanded
}

public enum HistoryStorageError: Error, Equatable, LocalizedError, Sendable {
    case symlinkRejected(redactedPath: String)
    case nonRegularFile(redactedPath: String)
    case payloadTooLarge(byteCount: Int, limit: Int)
    case unreadableLocation(redactedPath: String)

    public var errorDescription: String? {
        switch self {
        case .symlinkRejected(let path):
            return "Refused symbolic link at \(PathRedactor.redact(path))."
        case .nonRegularFile(let path):
            return "Expected regular file at \(PathRedactor.redact(path))."
        case .payloadTooLarge(let byteCount, let limit):
            return "History store payload (\(byteCount) bytes) exceeds \(limit) byte limit."
        case .unreadableLocation(let path):
            return "Unavailable history storage location \(PathRedactor.redact(path))."
        }
    }
}

public struct HistoryEntry: Identifiable, Equatable, Codable, Sendable {
    public let id: String
    public let displayName: String
    public let redactedPath: String
    public let title: String
    public let bodyPreview: String
    public let lastOpenedAt: Date
    public let openCount: Int
    public let missing: Bool
    public let byteCount: Int?
    public let via: WireOpenVia
    public let bookmarkData: Data?
    internal let localFilePath: String?

    enum CodingKeys: String, CodingKey {
        case id
        case displayName
        case redactedPath
        case title
        case bodyPreview
        case lastOpenedAt
        case openCount
        case missing
        case byteCount
        case via
        case bookmarkData
        case localFilePath
    }

    public init(
        id: String,
        displayName: String,
        redactedPath: String,
        title: String,
        bodyPreview: String,
        lastOpenedAt: Date = Date(),
        openCount: Int = 1,
        missing: Bool = false,
        byteCount: Int? = nil,
        via: WireOpenVia = .picker,
        bookmarkData: Data? = nil,
        localFilePath: String? = nil
    ) {
        self.id = id
        self.displayName = IOSDisplayNamePolicy().displayName(for: displayName)
        self.redactedPath = PathRedactor.redact(redactedPath)
        let cleanTitle = Self.sanitizedExcerpt(title, maxCharacters: 160)
        self.title = cleanTitle.isEmpty ? self.displayName : cleanTitle
        self.bodyPreview = Self.sanitizedExcerpt(bodyPreview, maxCharacters: 4096)
        self.lastOpenedAt = lastOpenedAt
        self.openCount = max(1, openCount)
        self.missing = missing
        self.byteCount = byteCount
        self.via = via
        self.bookmarkData = bookmarkData
        self.localFilePath = localFilePath
    }

    public var searchDocument: SearchDocumentInput {
        SearchDocumentInput(id: id, title: title, body: bodyPreview)
    }

    public func wireLedgerEntry() -> WireRecentLedgerEntry {
        WireRecentLedgerEntry(
            entryId: id,
            displayName: displayName,
            redactedPath: redactedPath,
            lastOpenedAt: HistoryTimestampFormatter.iso8601UTC(lastOpenedAt),
            missing: missing
        )
    }

    public func updating(
        lastOpenedAt: Date? = nil,
        openCount: Int? = nil,
        missing: Bool? = nil,
        title: String? = nil,
        bodyPreview: String? = nil,
        byteCount: Int? = nil,
        via: WireOpenVia? = nil,
        bookmarkData: Data? = nil,
        localFilePath: String? = nil
    ) -> HistoryEntry {
        HistoryEntry(
            id: id,
            displayName: displayName,
            redactedPath: redactedPath,
            title: title ?? self.title,
            bodyPreview: bodyPreview ?? self.bodyPreview,
            lastOpenedAt: lastOpenedAt ?? self.lastOpenedAt,
            openCount: openCount ?? self.openCount,
            missing: missing ?? self.missing,
            byteCount: byteCount ?? self.byteCount,
            via: via ?? self.via,
            bookmarkData: bookmarkData ?? self.bookmarkData,
            localFilePath: localFilePath ?? self.localFilePath
        )
    }

    public static func opaqueIdentifier(for sourceIdentifier: String) -> String {
        let digest = SHA256.hash(data: Data(sourceIdentifier.utf8))
        let hex = digest.prefix(16).map { String(format: "%02x", $0) }.joined()
        return "hist:\(hex)"
    }

    private static func sanitizedExcerpt(_ text: String, maxCharacters: Int) -> String {
        let normalized = text
            .unicodeScalars
            .map { CharacterSet.controlCharacters.contains($0) ? UnicodeScalar(32)! : $0 }
        let flattened = String(String.UnicodeScalarView(normalized))
            .split(whereSeparator: { $0.isWhitespace })
            .joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return String(flattened.prefix(maxCharacters))
    }
}

public struct HistorySearchResult: Identifiable, Equatable, Sendable {
    public let entry: HistoryEntry
    public let score: Double

    public var id: String { entry.id }

    public init(entry: HistoryEntry, score: Double) {
        self.entry = entry
        self.score = score
    }
}

public struct HistoryDiagnosticEvent: Equatable, Codable, Sendable {
    public let timestamp: String
    public let category: String
    public let redactedPath: String?
    public let message: String

    public init(
        timestamp: String = HistoryTimestampFormatter.iso8601UTC(Date()),
        category: String,
        redactedPath: String? = nil,
        message: String
    ) {
        self.timestamp = timestamp
        self.category = category
        self.redactedPath = redactedPath.map(PathRedactor.redact)
        self.message = PathRedactor.redactMessage(message)
    }
}

public struct HistoryDiagnosticsReport: Equatable, Codable, Sendable {
    public let entryCount: Int
    public let missingCount: Int
    public let indexedTermCount: Int
    public let semanticRecallEnabled: Bool
    public let historyFilePresent: Bool
    public let searchIndexFilePresent: Bool
    public let storageDirectoryRedacted: String
    public let redactedPaths: [String]
    public let events: [HistoryDiagnosticEvent]

    public init(
        entryCount: Int,
        missingCount: Int,
        indexedTermCount: Int,
        semanticRecallEnabled: Bool,
        historyFilePresent: Bool,
        searchIndexFilePresent: Bool,
        storageDirectoryRedacted: String,
        redactedPaths: [String],
        events: [HistoryDiagnosticEvent]
    ) {
        self.entryCount = entryCount
        self.missingCount = missingCount
        self.indexedTermCount = indexedTermCount
        self.semanticRecallEnabled = semanticRecallEnabled
        self.historyFilePresent = historyFilePresent
        self.searchIndexFilePresent = searchIndexFilePresent
        self.storageDirectoryRedacted = PathRedactor.redact(storageDirectoryRedacted)
        self.redactedPaths = redactedPaths.map(PathRedactor.redact)
        self.events = events
    }
}

public enum HistoryTimestampFormatter {
    public static func iso8601UTC(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
