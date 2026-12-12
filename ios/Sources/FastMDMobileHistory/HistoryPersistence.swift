import Foundation

public struct PersistedHistoryPayload: Equatable, Codable, Sendable {
    public let schemaVersion: Int
    public let entries: [HistoryEntry]

    public init(schemaVersion: Int = 1, entries: [HistoryEntry]) {
        self.schemaVersion = schemaVersion
        self.entries = entries
    }
}

/// Manages atomic App Data (`Application Support`) persistence and full file deletion for history and offline search index.
public struct HistoryPersistence: Equatable, Sendable {
    public static let defaultMaximumByteCount = 8 * 1_024 * 1_024

    public let directoryURL: URL
    public let historyFileURL: URL
    public let searchIndexFileURL: URL
    public let maximumByteCount: Int

    public init(
        directoryURL: URL,
        historyFileName: String = "history.json",
        searchIndexFileName: String = "search-index.json",
        maximumByteCount: Int = HistoryPersistence.defaultMaximumByteCount
    ) {
        self.directoryURL = directoryURL
        self.historyFileURL = directoryURL.appendingPathComponent(historyFileName, isDirectory: false)
        self.searchIndexFileURL = directoryURL.appendingPathComponent(searchIndexFileName, isDirectory: false)
        self.maximumByteCount = max(1_024, maximumByteCount)
    }

    public static func applicationSupportDirectory(
        appFolderName: String = "FastMD",
        fileManager: FileManager = .default
    ) -> URL {
        let base = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fileManager.temporaryDirectory
        return base
            .appendingPathComponent(appFolderName, isDirectory: true)
            .appendingPathComponent("History", isDirectory: true)
    }

    public func loadEntries(fileManager: FileManager = .default) throws -> [HistoryEntry] {
        guard fileManager.fileExists(atPath: historyFileURL.path) else {
            return []
        }
        try validateReadableFile(historyFileURL, fileManager: fileManager)
        let data = try Data(contentsOf: historyFileURL)
        guard data.count <= maximumByteCount else {
            throw HistoryStorageError.payloadTooLarge(byteCount: data.count, limit: maximumByteCount)
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(PersistedHistoryPayload.self, from: data).entries
    }

    public func loadSearchIndex(fileManager: FileManager = .default) throws -> BM25SearchIndex? {
        guard fileManager.fileExists(atPath: searchIndexFileURL.path) else {
            return nil
        }
        try validateReadableFile(searchIndexFileURL, fileManager: fileManager)
        let data = try Data(contentsOf: searchIndexFileURL)
        guard data.count <= maximumByteCount else {
            throw HistoryStorageError.payloadTooLarge(byteCount: data.count, limit: maximumByteCount)
        }
        return try JSONDecoder().decode(BM25SearchIndex.self, from: data)
    }

    public func save(
        entries: [HistoryEntry],
        searchIndex: BM25SearchIndex,
        fileManager: FileManager = .default
    ) throws {
        try ensureWritableDirectory(fileManager: fileManager)

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        encoder.dateEncodingStrategy = .iso8601

        let historyData = try encoder.encode(PersistedHistoryPayload(entries: entries))
        let indexData = try JSONEncoder().encode(searchIndex)

        try validatePayloadSize(historyData)
        try validatePayloadSize(indexData)

        try writeProtectedAtomically(historyData, to: historyFileURL, fileManager: fileManager)
        try writeProtectedAtomically(indexData, to: searchIndexFileURL, fileManager: fileManager)
    }

    /// Removes both the persisted history file and offline search index file from disk.
    public func clearAllFiles(fileManager: FileManager = .default) throws {
        if isSymbolicLink(directoryURL, fileManager: fileManager) {
            throw HistoryStorageError.symlinkRejected(redactedPath: directoryURL.path)
        }
        for fileURL in [historyFileURL, searchIndexFileURL] {
            if isSymbolicLink(fileURL, fileManager: fileManager) {
                throw HistoryStorageError.symlinkRejected(redactedPath: fileURL.path)
            }
            if fileManager.fileExists(atPath: fileURL.path) {
                try fileManager.removeItem(at: fileURL)
            }
        }
    }

    public func historyFileExists(fileManager: FileManager = .default) -> Bool {
        fileManager.fileExists(atPath: historyFileURL.path)
    }

    public func searchIndexFileExists(fileManager: FileManager = .default) -> Bool {
        fileManager.fileExists(atPath: searchIndexFileURL.path)
    }

    private func ensureWritableDirectory(fileManager: FileManager) throws {
        if isSymbolicLink(directoryURL, fileManager: fileManager) {
            throw HistoryStorageError.symlinkRejected(redactedPath: directoryURL.path)
        }
        var isDir: ObjCBool = false
        if fileManager.fileExists(atPath: directoryURL.path, isDirectory: &isDir) {
            guard isDir.boolValue else {
                throw HistoryStorageError.nonRegularFile(redactedPath: directoryURL.path)
            }
            return
        }
        try fileManager.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: NSNumber(value: 0o700)]
        )
    }

    private func validateReadableFile(_ fileURL: URL, fileManager: FileManager) throws {
        if isSymbolicLink(directoryURL, fileManager: fileManager) {
            throw HistoryStorageError.symlinkRejected(redactedPath: directoryURL.path)
        }
        if isSymbolicLink(fileURL, fileManager: fileManager) {
            throw HistoryStorageError.symlinkRejected(redactedPath: fileURL.path)
        }
        var isDir: ObjCBool = false
        guard fileManager.fileExists(atPath: fileURL.path, isDirectory: &isDir), !isDir.boolValue else {
            throw HistoryStorageError.nonRegularFile(redactedPath: fileURL.path)
        }
    }

    private func validatePayloadSize(_ data: Data) throws {
        guard data.count <= maximumByteCount else {
            throw HistoryStorageError.payloadTooLarge(byteCount: data.count, limit: maximumByteCount)
        }
    }

    private func writeProtectedAtomically(
        _ data: Data,
        to fileURL: URL,
        fileManager: FileManager
    ) throws {
        if isSymbolicLink(fileURL, fileManager: fileManager) {
            throw HistoryStorageError.symlinkRejected(redactedPath: fileURL.path)
        }
        if #available(macOS 11.0, iOS 14.0, *) {
            try data.write(to: fileURL, options: [.atomic, .completeFileProtectionUnlessOpen])
        } else {
            try data.write(to: fileURL, options: [.atomic])
        }
        try? fileManager.setAttributes([.posixPermissions: NSNumber(value: 0o600)], ofItemAtPath: fileURL.path)
        var mutableURL = fileURL
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try? mutableURL.setResourceValues(resourceValues)
    }

    private func isSymbolicLink(_ url: URL, fileManager: FileManager) -> Bool {
        if (try? fileManager.destinationOfSymbolicLink(atPath: url.path)) != nil {
            return true
        }
        let values = try? url.resourceValues(forKeys: [.isSymbolicLinkKey])
        return values?.isSymbolicLink == true
    }
}
