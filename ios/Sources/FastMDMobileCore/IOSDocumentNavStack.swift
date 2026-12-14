import Foundation

public enum IOSNavAccess: String, Equatable, Sendable {
    case read
    case write
}

public struct IOSScrollAnchor: Equatable, Sendable {
    public let blockIndex: Int
    public let offsetPx: Double
    public let blockId: String?
    public let occurrence: Int
    public let layoutKey: String?
    public let fallbackY: Double

    public static let origin = IOSScrollAnchor()

    public init(
        blockIndex: Int = 0,
        offsetPx: Double = 0,
        blockId: String? = nil,
        occurrence: Int = 0,
        layoutKey: String? = nil,
        fallbackY: Double = 0
    ) {
        self.blockIndex = max(0, blockIndex)
        self.offsetPx = offsetPx.isFinite ? offsetPx : 0
        self.blockId = blockId
        self.occurrence = max(0, occurrence)
        self.layoutKey = layoutKey
        self.fallbackY = fallbackY.isFinite ? fallbackY : 0
    }
}

public struct IOSNavDocument: Equatable, Sendable {
    public let documentKey: String
    public let uri: String
    public let displayName: String
    public let revision: String
    public let grantRef: String?
    public let access: IOSNavAccess

    public init(
        documentKey: String,
        uri: String,
        displayName: String,
        revision: String,
        grantRef: String? = nil,
        access: IOSNavAccess = .read
    ) {
        self.documentKey = documentKey
        self.uri = uri
        self.displayName = displayName
        self.revision = revision
        self.grantRef = grantRef
        self.access = access
    }
}

public struct IOSNavEntry: Equatable, Sendable {
    public let visitId: UUID
    public let documentKey: String
    public let uri: String
    public let displayName: String
    public let revision: String
    public let grantRef: String?
    public let access: IOSNavAccess
    public let anchor: IOSScrollAnchor

    public init(
        visitId: UUID = UUID(),
        documentKey: String,
        uri: String,
        displayName: String,
        revision: String,
        grantRef: String? = nil,
        access: IOSNavAccess = .read,
        anchor: IOSScrollAnchor = .origin
    ) {
        self.visitId = visitId
        self.documentKey = documentKey
        self.uri = uri
        self.displayName = displayName
        self.revision = revision
        self.grantRef = grantRef
        self.access = access
        self.anchor = anchor
    }

    public var document: IOSNavDocument {
        IOSNavDocument(
            documentKey: documentKey,
            uri: uri,
            displayName: displayName,
            revision: revision,
            grantRef: grantRef,
            access: access
        )
    }

    func updating(anchor: IOSScrollAnchor) -> IOSNavEntry {
        IOSNavEntry(
            visitId: visitId,
            documentKey: documentKey,
            uri: uri,
            displayName: displayName,
            revision: revision,
            grantRef: grantRef,
            access: access,
            anchor: anchor
        )
    }

    func updating(document: IOSNavDocument) -> IOSNavEntry {
        IOSNavEntry(
            visitId: visitId,
            documentKey: document.documentKey,
            uri: document.uri,
            displayName: document.displayName,
            revision: document.revision,
            grantRef: document.grantRef,
            access: document.access,
            anchor: anchor
        )
    }
}

public enum IOSNavIntent: String, Equatable, Sendable {
    case root
    case nested
    case back
    case forward
    case close
}

public enum IOSDirtyPromptDecision: String, Equatable, Sendable {
    case save
    case discard
    case cancel
}

public enum IOSNavStackError: Error, Equatable, Sendable {
    case historyFull
    case invalidAnchor
}

public struct IOSNavigationGuard: Sendable {
    public let isDirty: @Sendable () -> Bool
    public let isSaving: @Sendable () -> Bool
    public let prompt: @Sendable () async -> IOSDirtyPromptDecision
    public let save: @Sendable () async -> Bool
    public let capture: @Sendable () -> IOSScrollAnchor
    public let restore: (@Sendable (IOSNavEntry) async throws -> IOSNavDocument)?

    public init(
        isDirty: @escaping @Sendable () -> Bool = { false },
        isSaving: @escaping @Sendable () -> Bool = { false },
        prompt: @escaping @Sendable () async -> IOSDirtyPromptDecision = { .cancel },
        save: @escaping @Sendable () async -> Bool = { false },
        capture: @escaping @Sendable () -> IOSScrollAnchor = { .origin },
        restore: (@Sendable (IOSNavEntry) async throws -> IOSNavDocument)? = nil
    ) {
        self.isDirty = isDirty
        self.isSaving = isSaving
        self.prompt = prompt
        self.save = save
        self.capture = capture
        self.restore = restore
    }

    public static let clean = IOSNavigationGuard()
}

/// Per-scene browser-style document navigation stack matching cross-platform v1 vectors.
/// Forward branch is truncated ONLY after a new nested target resolves and loads successfully.
public final class IOSDocumentNavStack {
    public static let defaultMaxEntries = 256

    public private(set) var entries: [IOSNavEntry] = []
    public private(set) var cursor: Int = -1
    public private(set) var epoch: UInt64 = 0
    public private(set) var isBusy: Bool = false

    private let guardPolicy: IOSNavigationGuard
    private let maxEntries: Int

    public init(
        guardPolicy: IOSNavigationGuard = .clean,
        maxEntries: Int = defaultMaxEntries
    ) {
        self.guardPolicy = guardPolicy
        self.maxEntries = maxEntries
    }

    public var current: IOSNavEntry? {
        guard cursor >= 0 && cursor < entries.count else { return nil }
        return entries[cursor]
    }

    public var canGoBack: Bool {
        cursor > 0
    }

    public var canGoForward: Bool {
        cursor >= 0 && cursor + 1 < entries.count
    }

    @discardableResult
    public func openRoot(_ document: IOSNavDocument) async throws -> Bool {
        try await openRoot { document }
    }

    @discardableResult
    public func openRoot(_ loader: @escaping () async throws -> IOSNavDocument) async throws -> Bool {
        try await move(intent: .root, loader: loader)
    }

    @discardableResult
    public func navigateNested(_ document: IOSNavDocument) async throws -> Bool {
        try await navigateNested { document }
    }

    @discardableResult
    public func navigateNested(_ loader: @escaping () async throws -> IOSNavDocument) async throws -> Bool {
        try await move(intent: .nested, loader: loader)
    }

    @discardableResult
    public func goBack() async throws -> Bool {
        try await move(intent: .back, loader: nil)
    }

    @discardableResult
    public func goForward() async throws -> Bool {
        try await move(intent: .forward, loader: nil)
    }

    @discardableResult
    public func closeReader() async throws -> Bool {
        try await move(intent: .close, loader: nil)
    }

    public func cancel() {
        epoch &+= 1
        isBusy = false
    }

    public func updateCurrentAnchor(_ anchor: IOSScrollAnchor) {
        guard cursor >= 0 && cursor < entries.count else { return }
        entries[cursor] = entries[cursor].updating(anchor: anchor)
    }

    public func updateCurrentDocument(_ document: IOSNavDocument) {
        guard cursor >= 0 && cursor < entries.count else { return }
        entries[cursor] = entries[cursor].updating(document: document)
    }

    private func move(
        intent: IOSNavIntent,
        loader: (() async throws -> IOSNavDocument)?
    ) async throws -> Bool {
        if isBusy
            || guardPolicy.isSaving()
            || (current == nil && intent != .root)
            || (intent == .back && !canGoBack)
            || (intent == .forward && !canGoForward) {
            return false
        }
        if intent == .nested && cursor >= maxEntries - 1 {
            throw IOSNavStackError.historyFull
        }

        isBusy = true
        epoch &+= 1
        let opEpoch = epoch
        defer {
            if epoch == opEpoch {
                isBusy = false
            }
        }

        if guardPolicy.isDirty() {
            let decision = await guardPolicy.prompt()
            if epoch != opEpoch || decision == .cancel {
                return false
            }
            if decision == .save {
                let saved = await guardPolicy.save()
                if epoch != opEpoch || !saved {
                    return false
                }
            }
        }
        if epoch != opEpoch || guardPolicy.isSaving() {
            return false
        }

        var next = entries
        var nextCursor = cursor

        func captureDeparture() {
            if let active = current, cursor >= 0 && cursor < next.count {
                let captured = guardPolicy.capture()
                next[cursor] = active.updating(anchor: captured)
            }
        }

        switch intent {
        case .close:
            next.removeAll()
            nextCursor = -1

        case .root, .nested:
            guard let loader else { return false }
            let doc = try await loader()
            if epoch != opEpoch || doc.documentKey.isEmpty || doc.revision.isEmpty {
                return false
            }
            captureDeparture()
            if intent == .root {
                next.removeAll()
            } else {
                let keepCount = nextCursor + 1
                if next.count > keepCount {
                    next.removeSubrange(keepCount..<next.count)
                }
            }
            nextCursor = next.count
            next.append(
                IOSNavEntry(
                    visitId: UUID(),
                    documentKey: doc.documentKey,
                    uri: doc.uri,
                    displayName: doc.displayName,
                    revision: doc.revision,
                    grantRef: doc.grantRef,
                    access: doc.access,
                    anchor: .origin
                )
            )

        case .back, .forward:
            nextCursor += (intent == .back ? -1 : 1)
            guard nextCursor >= 0 && nextCursor < next.count else { return false }
            let visit = next[nextCursor]
            let verified: IOSNavDocument
            if let restore = guardPolicy.restore {
                verified = try await restore(visit)
            } else {
                verified = visit.document
            }
            if epoch != opEpoch || verified.revision.isEmpty || verified.documentKey != visit.documentKey {
                return false
            }
            captureDeparture()
            next[nextCursor] = visit.updating(document: verified)
        }

        guard epoch == opEpoch else { return false }
        entries = next
        cursor = nextCursor
        return true
    }
}

/// Unified per-scene LRU snapshot cache bounded to 8 versions and 16 MiB total.
/// Memory warning eviction drops cached snapshots while keeping nav entries & scroll offsets intact.
public final class IOSSnapshotCache<Value> {
    public static var defaultMaxEntries: Int { 8 }
    public static var defaultMaxBytes: Int { 16 * 1024 * 1024 }

    private struct Record {
        let documentKey: String
        let value: Value
        let bytes: Int
    }

    public let maxEntries: Int
    public let maxBytes: Int

    private var records: [String: Record] = [:]
    private var order: [String] = [] // oldest at index 0, MRU at end
    public private(set) var totalBytes: Int = 0

    public init(
        maxEntries: Int = IOSSnapshotCache.defaultMaxEntries,
        maxBytes: Int = IOSSnapshotCache.defaultMaxBytes
    ) {
        self.maxEntries = max(1, maxEntries)
        self.maxBytes = max(1, maxBytes)
    }

    public var count: Int { records.count }

    public static func snapshotKey(
        for document: IOSNavDocument,
        parserVersion: String = "v2",
        metricsVersion: String = "v2"
    ) -> String {
        [
            document.documentKey,
            document.grantRef ?? "",
            document.access.rawValue,
            document.revision,
            parserVersion,
            metricsVersion
        ].joined(separator: "\u{001F}")
    }

    public func get(_ key: String) -> Value? {
        guard let record = records[key] else { return nil }
        if let idx = order.firstIndex(of: key) {
            order.remove(at: idx)
        }
        order.append(key)
        return record.value
    }

    @discardableResult
    public func put(_ key: String, value: Value, bytes: Int, documentKey: String? = nil) -> Bool {
        guard bytes > 0 else { return false }
        delete(key)
        guard bytes <= maxBytes else { return false }
        while records.count >= maxEntries || totalBytes + bytes > maxBytes {
            guard let oldest = order.first else { break }
            delete(oldest)
        }
        records[key] = Record(documentKey: documentKey ?? key, value: value, bytes: bytes)
        order.append(key)
        totalBytes += bytes
        return true
    }

    public func delete(_ key: String) {
        guard let removed = records.removeValue(forKey: key) else { return }
        totalBytes = max(0, totalBytes - removed.bytes)
        if let idx = order.firstIndex(of: key) {
            order.remove(at: idx)
        }
    }

    public func invalidate(documentKey: String) {
        let keys = records.compactMap { key, record in
            record.documentKey == documentKey ? key : nil
        }
        for key in keys {
            delete(key)
        }
    }

    public func onMemoryWarning() {
        records.removeAll()
        order.removeAll()
        totalBytes = 0
    }
}
