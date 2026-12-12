import Foundation

enum HostStoragePaths {
    static func defaultAppDataDirectory() -> URL {
        if let custom = ProcessInfo.processInfo.environment["FASTMD_DATA_DIR"],
           !custom.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: custom, isDirectory: true)
        }
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support", isDirectory: true)
        let dirName = RuntimeLogger.productName
        return appSupport.appendingPathComponent(dirName, isDirectory: true)
    }

    static func iso8601UTCString(from date: Date = Date()) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter.string(from: date)
    }
}

final class HostAppDataStore {
    private let fileURL: URL
    private let lock = NSLock()
    private var entries: [String: String]

    init(directory: URL = HostStoragePaths.defaultAppDataDirectory()) {
        self.fileURL = directory.appendingPathComponent("app_data.json", isDirectory: false)
        if let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode([String: String].self, from: data) {
            self.entries = decoded
        } else {
            self.entries = [:]
        }
    }

    func handleRequest(_ raw: [String: Any]) throws -> [String: Any] {
        let check = WireFormatCodec.validate(kind: .appDataRequest, value: raw)
        guard check.ok else {
            throw HostBridgeError(code: "E_BRIDGE_INVALID", message: check.errors.joined(separator: "; "))
        }
        guard let opRaw = raw["op"] as? String, let op = WireAppDataOp(rawValue: opRaw) else {
            throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "invalid appData op")
        }

        lock.lock()
        defer { lock.unlock() }

        switch op {
        case .get:
            guard let key = raw["key"] as? String else {
                throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "missing key")
            }
            if let value = entries[key] {
                return ["value": value]
            }
            return [:]

        case .put:
            guard let key = raw["key"] as? String, let value = raw["value"] as? String else {
                throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "missing key or value")
            }
            entries[key] = value
            try persistLocked()
            return ["value": value, "keys": entries.keys.sorted()]

        case .delete:
            guard let key = raw["key"] as? String else {
                throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "missing key")
            }
            entries.removeValue(forKey: key)
            try persistLocked()
            return ["keys": entries.keys.sorted()]

        case .clear:
            entries.removeAll()
            if FileManager.default.fileExists(atPath: fileURL.path) {
                try FileManager.default.removeItem(at: fileURL)
            }
            return ["keys": [String]()]
        }
    }

    private func persistLocked() throws {
        let dir = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(entries)
        try data.write(to: fileURL, options: .atomic)
    }
}

private struct HostLedgerSidecar: Codable {
    var paths: [String: String]
}

final class HostRecentLedgerStore {
    private static let maxEntries = 32
    private let ledgerURL: URL
    private let sidecarURL: URL
    private let lock = NSLock()
    private var entries: [WireRecentLedgerEntry]
    private var hostPaths: [String: String]

    init(directory: URL = HostStoragePaths.defaultAppDataDirectory()) {
        self.ledgerURL = directory.appendingPathComponent("recent_ledger.json", isDirectory: false)
        self.sidecarURL = directory.appendingPathComponent("recent_ledger_paths.json", isDirectory: false)

        if let data = try? Data(contentsOf: ledgerURL),
           let ledger = try? JSONDecoder().decode(WireRecentLedger.self, from: data) {
            self.entries = ledger.entries
        } else {
            self.entries = []
        }

        if let data = try? Data(contentsOf: sidecarURL),
           let sidecar = try? JSONDecoder().decode(HostLedgerSidecar.self, from: data) {
            self.hostPaths = sidecar.paths
        } else {
            self.hostPaths = [:]
        }
    }

    static func redactPath(for fileURL: URL) -> String {
        let canonical = fileURL.standardizedFileURL.resolvingSymlinksInPath()
        let home = FileManager.default.homeDirectoryForCurrentUser.standardizedFileURL.resolvingSymlinksInPath()
        let homePath = home.path.hasSuffix("/") ? home.path : home.path + "/"
        if canonical.path.hasPrefix(homePath) {
            let rel = String(canonical.path.dropFirst(homePath.count))
            return rel.isEmpty ? canonical.lastPathComponent : "~/\(rel)"
        }
        let parent = canonical.deletingLastPathComponent().lastPathComponent
        let name = canonical.lastPathComponent
        if !parent.isEmpty && parent != "/" {
            return "\(parent)/\(name)"
        }
        return name
    }

    func recordOpen(
        entryId: String,
        displayName: String,
        redactedPath: String,
        openedAt: String,
        fileURL: URL
    ) throws {
        lock.lock()
        defer { lock.unlock() }

        let canonical = fileURL.standardizedFileURL.resolvingSymlinksInPath()
        entries.removeAll { $0.entryId == entryId }
        entries.insert(
            WireRecentLedgerEntry(
                entryId: entryId,
                displayName: displayName,
                redactedPath: redactedPath,
                lastOpenedAt: openedAt,
                missing: !Self.isRegularFile(at: canonical)
            ),
            at: 0
        )
        hostPaths[entryId] = canonical.path

        if entries.count > Self.maxEntries {
            let dropped = entries.dropFirst(Self.maxEntries)
            for item in dropped {
                hostPaths.removeValue(forKey: item.entryId)
            }
            entries = Array(entries.prefix(Self.maxEntries))
        }
        try persistLocked()
    }

    func snapshot() -> WireRecentLedger {
        lock.lock()
        defer { lock.unlock() }

        let refreshed = entries.map { entry -> WireRecentLedgerEntry in
            let exists: Bool
            if let path = hostPaths[entry.entryId] {
                exists = Self.isRegularFile(at: URL(fileURLWithPath: path))
            } else {
                exists = false
            }
            return WireRecentLedgerEntry(
                entryId: entry.entryId,
                displayName: entry.displayName,
                redactedPath: entry.redactedPath,
                lastOpenedAt: entry.lastOpenedAt,
                missing: !exists
            )
        }
        entries = refreshed
        return WireRecentLedger(entries: refreshed)
    }

    func resolveHostURL(for entryId: String) -> URL? {
        lock.lock()
        let path = hostPaths[entryId]
        lock.unlock()
        guard let path else { return nil }
        return URL(fileURLWithPath: path)
    }

    private static func isRegularFile(at url: URL) -> Bool {
        (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
    }

    private func persistLocked() throws {
        let dir = ledgerURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(WireRecentLedger(entries: entries)).write(to: ledgerURL, options: .atomic)
        try encoder.encode(HostLedgerSidecar(paths: hostPaths)).write(to: sidecarURL, options: .atomic)
    }
}
