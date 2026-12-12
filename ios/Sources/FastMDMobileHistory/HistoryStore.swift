import Combine
import FastMDMobileCore
import Foundation

public struct HistoryOpenRequest: Equatable, Sendable {
    public let documentID: String
    public let displayName: String
    public let sourcePath: String
    public let title: String
    public let bodyText: String
    public let via: WireOpenVia
    public let openedAt: Date
    public let byteCount: Int?
    public let bookmarkData: Data?
    public let localFilePath: String?
    public let trigger: DocumentOpenTrigger

    public init(
        documentID: String? = nil,
        displayName: String,
        sourcePath: String,
        title: String? = nil,
        bodyText: String,
        via: WireOpenVia = .picker,
        openedAt: Date = Date(),
        byteCount: Int? = nil,
        bookmarkData: Data? = nil,
        localFilePath: String? = nil,
        trigger: DocumentOpenTrigger = .explicitOpen
    ) {
        let resolvedID = documentID ?? HistoryEntry.opaqueIdentifier(for: sourcePath)
        self.documentID = resolvedID
        self.displayName = displayName
        self.sourcePath = sourcePath
        self.title = title ?? displayName
        self.bodyText = bodyText
        self.via = via
        self.openedAt = openedAt
        self.byteCount = byteCount
        self.bookmarkData = bookmarkData
        self.localFilePath = localFilePath
        self.trigger = trigger
    }

    public init(
        loadResult: MarkdownLoadResult,
        sourceURL: URL? = nil,
        renderedBlocks: [NativeMarkdownBlockPresentation] = [],
        via: WireOpenVia = .picker,
        trigger: DocumentOpenTrigger = .explicitOpen
    ) {
        let headingTitle = renderedBlocks.first(where: { $0.role == .heading })?.plainText
        let body = renderedBlocks.isEmpty
            ? loadResult.source
            : renderedBlocks.map(\.plainText).joined(separator: " ")
        let rawPath = sourceURL?.path ?? loadResult.metadata.displayName

        self.init(
            documentID: HistoryEntry.opaqueIdentifier(for: loadResult.handle.identifier),
            displayName: loadResult.metadata.displayName,
            sourcePath: rawPath,
            title: headingTitle ?? loadResult.metadata.displayName,
            bodyText: body,
            via: via,
            openedAt: loadResult.loadedAt,
            byteCount: loadResult.metadata.byteCount,
            bookmarkData: loadResult.handle.bookmarkData,
            localFilePath: sourceURL?.isFileURL == true ? sourceURL?.path : nil,
            trigger: trigger
        )
    }
}

/// Offline document history & search store: records only on explicit opens, supports missing-file states,
/// persists history + search index in App Data, and deletes both files on clear().
public final class HistoryStore: ObservableObject {
    @Published public private(set) var entries: [HistoryEntry] = []
    @Published public private(set) var searchIndex: BM25SearchIndex = BM25SearchIndex()
    @Published public private(set) var panelPresentation: HistoryPanelPresentation = .collapsed
    @Published public private(set) var diagnosticEvents: [HistoryDiagnosticEvent] = []

    public let persistence: HistoryPersistence
    public let capacity: Int
    public let semanticRecallConfiguration: SemanticRecallConfiguration
    public let semanticRecallProvider: any SemanticRecallProvider

    private let fileManager: FileManager
    private let existenceCheck: ((HistoryEntry) -> Bool)?

    public init(
        persistence: HistoryPersistence = HistoryPersistence(
            directoryURL: HistoryPersistence.applicationSupportDirectory()
        ),
        capacity: Int = 100,
        semanticRecallConfiguration: SemanticRecallConfiguration = .disabledDefault,
        semanticRecallProvider: any SemanticRecallProvider = DisabledSemanticRecallProvider(),
        fileManager: FileManager = .default,
        existenceCheck: ((HistoryEntry) -> Bool)? = nil
    ) {
        self.persistence = persistence
        self.capacity = max(1, capacity)
        self.semanticRecallConfiguration = semanticRecallConfiguration
        self.semanticRecallProvider = semanticRecallProvider
        self.fileManager = fileManager
        self.existenceCheck = existenceCheck
        reloadFromDisk()
    }

    public var isPanelCollapsed: Bool {
        panelPresentation == .collapsed
    }

    public var isSemanticRecallEnabled: Bool {
        semanticRecallConfiguration.isEnabled && semanticRecallProvider.isEnabled
    }

    public func setPanelPresentation(_ presentation: HistoryPanelPresentation) {
        panelPresentation = presentation
    }

    public func togglePanelPresentation() {
        panelPresentation = panelPresentation == .collapsed ? .expanded : .collapsed
    }

    public func reloadFromDisk() {
        do {
            let loadedEntries = try persistence.loadEntries(fileManager: fileManager)
            entries = Self.sortedAndBounded(loadedEntries, limit: capacity)
            if let loadedIndex = try persistence.loadSearchIndex(fileManager: fileManager),
               loadedIndex.documentCount == entries.count {
                searchIndex = loadedIndex
            } else {
                searchIndex = BM25SearchIndex(documents: entries.map(\.searchDocument))
            }
            refreshAvailability(exists: existenceCheck)
        } catch {
            entries = []
            searchIndex = BM25SearchIndex()
            recordDiagnostic(
                category: "load-failed",
                redactedPath: persistence.historyFileURL.path,
                message: "Failed to load history: \(error.localizedDescription)"
            )
        }
    }

    /// Records a history item only when `request.trigger == .explicitOpen`. Passive selection/preview is a no-op.
    @discardableResult
    public func recordOpen(_ request: HistoryOpenRequest) -> Bool {
        guard request.trigger == .explicitOpen else {
            return false
        }

        let existing = entries.first { $0.id == request.documentID }
        let updated = HistoryEntry(
            id: request.documentID,
            displayName: request.displayName,
            redactedPath: request.sourcePath,
            title: request.title,
            bodyPreview: request.bodyText,
            lastOpenedAt: max(request.openedAt, existing?.lastOpenedAt ?? request.openedAt),
            openCount: (existing?.openCount ?? 0) + 1,
            missing: false,
            byteCount: request.byteCount ?? existing?.byteCount,
            via: request.via,
            bookmarkData: request.bookmarkData ?? existing?.bookmarkData,
            localFilePath: request.localFilePath ?? existing?.localFilePath
        )

        var nextEntries = entries.filter { $0.id != request.documentID }
        nextEntries.insert(updated, at: 0)
        entries = Self.sortedAndBounded(nextEntries, limit: capacity)
        searchIndex = BM25SearchIndex(documents: entries.map(\.searchDocument))
        persistState(contextPath: request.sourcePath)
        return true
    }

    /// Passive selection changes must never write history or create index files.
    public func handlePassiveSelectionChanged(documentIDs: [String]) {
        _ = documentIDs
    }

    /// Updates `missing` status on all entries without throwing if source files have been deleted.
    @discardableResult
    public func refreshAvailability(exists customExists: ((HistoryEntry) -> Bool)? = nil) -> [HistoryEntry] {
        let checker = customExists ?? existenceCheck ?? { [fileManager] entry in
            Self.defaultFileExists(for: entry, fileManager: fileManager)
        }
        entries = entries.map { entry in
            let available = checker(entry)
            if available == !entry.missing {
                return entry
            }
            return entry.updating(missing: !available)
        }
        return entries
    }

    public func entry(id: String) -> HistoryEntry? {
        refreshAvailability(exists: existenceCheck)
        return entries.first { $0.id == id }
    }

    public func search(_ query: String, limit k: Int = 10) -> [HistorySearchResult] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, k > 0 else { return [] }

        let refreshed = refreshAvailability(exists: existenceCheck)
        let byID = Dictionary(uniqueKeysWithValues: refreshed.map { ($0.id, $0) })
        let hits = searchIndex.query(trimmed, limit: k)

        var combined = hits.compactMap { hit -> HistorySearchResult? in
            guard let entry = byID[hit.id] else { return nil }
            return HistorySearchResult(entry: entry, score: hit.score)
        }

        if isSemanticRecallEnabled, combined.count < k {
            let existingIDs = Set(combined.map(\.id))
            for candidate in semanticRecallProvider.recallCandidates(for: trimmed, limit: k) {
                guard !existingIDs.contains(candidate.id),
                      let entry = byID[candidate.id] else { continue }
                combined.append(HistorySearchResult(entry: entry, score: candidate.score))
                if combined.count >= k { break }
            }
        }

        return combined
    }

    public func wireLedger() -> WireRecentLedger {
        let current = refreshAvailability(exists: existenceCheck)
        return WireRecentLedger(entries: current.map { $0.wireLedgerEntry() })
    }

    /// Clears all entries, resets the offline index, and deletes both `history.json` and `search-index.json`.
    public func clear() throws {
        entries = []
        searchIndex = BM25SearchIndex()
        try persistence.clearAllFiles(fileManager: fileManager)
        recordDiagnostic(
            category: "history-cleared",
            redactedPath: persistence.directoryURL.path,
            message: "Cleared history and deleted search index."
        )
    }

    public func diagnostics() -> HistoryDiagnosticsReport {
        let current = refreshAvailability(exists: existenceCheck)
        return HistoryDiagnosticsReport(
            entryCount: current.count,
            missingCount: current.filter(\.missing).count,
            indexedTermCount: searchIndex.vocabularyCount,
            semanticRecallEnabled: isSemanticRecallEnabled,
            historyFilePresent: persistence.historyFileExists(fileManager: fileManager),
            searchIndexFilePresent: persistence.searchIndexFileExists(fileManager: fileManager),
            storageDirectoryRedacted: persistence.directoryURL.path,
            redactedPaths: current.map(\.redactedPath),
            events: diagnosticEvents
        )
    }

    private func persistState(contextPath: String) {
        do {
            try persistence.save(entries: entries, searchIndex: searchIndex, fileManager: fileManager)
        } catch {
            recordDiagnostic(
                category: "save-failed",
                redactedPath: contextPath,
                message: "Failed to persist history: \(error.localizedDescription)"
            )
        }
    }

    private func recordDiagnostic(category: String, redactedPath: String?, message: String) {
        diagnosticEvents.append(
            HistoryDiagnosticEvent(
                category: category,
                redactedPath: redactedPath,
                message: message
            )
        )
        if diagnosticEvents.count > 64 {
            diagnosticEvents.removeFirst(diagnosticEvents.count - 64)
        }
    }

    private static func sortedAndBounded(_ entries: [HistoryEntry], limit: Int) -> [HistoryEntry] {
        var uniqueByID: [String: HistoryEntry] = [:]
        for entry in entries {
            if let existing = uniqueByID[entry.id], existing.lastOpenedAt > entry.lastOpenedAt {
                continue
            }
            uniqueByID[entry.id] = entry
        }
        return Array(
            uniqueByID.values
                .sorted { lhs, rhs in
                    if lhs.lastOpenedAt != rhs.lastOpenedAt {
                        return lhs.lastOpenedAt > rhs.lastOpenedAt
                    }
                    return lhs.id < rhs.id
                }
                .prefix(limit)
        )
    }

    private static func defaultFileExists(for entry: HistoryEntry, fileManager: FileManager) -> Bool {
        if let localPath = entry.localFilePath {
            return fileManager.fileExists(atPath: localPath)
        }
        if let bookmarkData = entry.bookmarkData {
            var isStale = false
            if let url = try? URL(
                resolvingBookmarkData: bookmarkData,
                options: [],
                relativeTo: nil,
                bookmarkDataIsStale: &isStale
            ) {
                return !isStale && fileManager.fileExists(atPath: url.path)
            }
            return false
        }
        return true
    }
}
