import Foundation

struct PreviewDocumentKey: Hashable {
    let path: String
    let selectedWidthTierIndex: Int
    let backgroundMode: MarkdownRenderer.BackgroundMode
}

struct PreviewDocumentSnapshot {
    let key: PreviewDocumentKey
    let fileURL: URL
    let title: String
    let markdown: String
    let contentBaseURL: URL
    let fingerprint: MarkdownDocumentFingerprint
    let byteCount: Int
}

enum PreviewDocumentLoader {
    static func load(
        fileURL: URL,
        selectedWidthTierIndex: Int,
        backgroundMode: MarkdownRenderer.BackgroundMode
    ) throws -> PreviewDocumentSnapshot {
        let document = try MarkdownDocumentPolicy.load(fileURL: fileURL)
        let normalizedURL = document.fileURL
        return PreviewDocumentSnapshot(
            key: PreviewDocumentKey(
                path: normalizedURL.path,
                selectedWidthTierIndex: selectedWidthTierIndex,
                backgroundMode: backgroundMode
            ),
            fileURL: normalizedURL,
            title: normalizedURL.lastPathComponent,
            markdown: document.markdown,
            contentBaseURL: normalizedURL.deletingLastPathComponent(),
            fingerprint: document.fingerprint,
            byteCount: document.byteCount
        )
    }
}

final class PreviewDocumentCache {
    private var snapshots: [PreviewDocumentKey: PreviewDocumentSnapshot] = [:]
    private var accessOrder: [PreviewDocumentKey] = []
    private var totalByteCount = 0
    private let entryLimit = 24
    private let totalByteLimit = 6 * 1024 * 1024

    func snapshot(
        for fileURL: URL,
        selectedWidthTierIndex: Int,
        backgroundMode: MarkdownRenderer.BackgroundMode
    ) -> PreviewDocumentSnapshot? {
        let normalizedURL = fileURL.standardizedFileURL
        let key = PreviewDocumentKey(
            path: normalizedURL.path,
            selectedWidthTierIndex: selectedWidthTierIndex,
            backgroundMode: backgroundMode
        )
        guard let snapshot = snapshots[key] else { return nil }
        guard snapshot.fingerprint.matches(fileURL: normalizedURL) else {
            removeSnapshot(forKey: key)
            return nil
        }
        touch(key)
        return snapshot
    }

    func store(_ snapshot: PreviewDocumentSnapshot) {
        removeSnapshot(forKey: snapshot.key)
        snapshots[snapshot.key] = snapshot
        totalByteCount += snapshot.byteCount
        touch(snapshot.key)
        evictIfNeeded()
    }

    func invalidate(fileURL: URL) {
        let normalizedPath = fileURL.standardizedFileURL.path
        snapshots.keys
            .filter { $0.path == normalizedPath }
            .forEach(removeSnapshot(forKey:))
    }

    private func touch(_ key: PreviewDocumentKey) {
        accessOrder.removeAll(where: { $0 == key })
        accessOrder.append(key)
    }

    private func removeSnapshot(forKey key: PreviewDocumentKey) {
        if let existing = snapshots.removeValue(forKey: key) {
            totalByteCount -= existing.byteCount
        }
        accessOrder.removeAll(where: { $0 == key })
    }

    private func evictIfNeeded() {
        while snapshots.count > entryLimit || totalByteCount > totalByteLimit {
            guard let oldest = accessOrder.first else { break }
            removeSnapshot(forKey: oldest)
        }
    }
}
