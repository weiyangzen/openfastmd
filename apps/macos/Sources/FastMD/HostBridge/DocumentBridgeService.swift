import Foundation

struct HostBridgeError: Error, Sendable { let code: String; let message: String }

struct OpenedDocumentSession: Sendable {
    let documentId: String
    let fileURL: URL
    let displayName: String
    let redactedPath: String
    let openedAt: String
    let markdown: String
    let fingerprint: WireFingerprint
    let docFingerprint: MarkdownDocumentFingerprint
    let openedEvent: WireDocumentOpened
}

struct ExtractedDiagramFence: Equatable, Sendable {
    let index: Int
    let lang: String
    let startLine: Int
    let endLine: Int
    let source: String
}

final class DocumentBridgeService {
    let appDataStore: HostAppDataStore
    let recentLedgerStore: HostRecentLedgerStore
    private let lock = NSLock()
    private var nextSequence = 0
    private var idToURL: [String: URL] = [:]
    private var pathToID: [String: String] = [:]

    init(dataDirectory: URL = HostStoragePaths.defaultAppDataDirectory()) {
        self.appDataStore = HostAppDataStore(directory: dataDirectory)
        self.recentLedgerStore = HostRecentLedgerStore(directory: dataDirectory)
    }

    func openLocalMarkdown(fileURL: URL, via: WireOpenVia = .space) throws -> OpenedDocumentSession {
        let freshInputURL = URL(fileURLWithPath: fileURL.standardizedFileURL.path)
        let loaded = try MarkdownDocumentPolicy.load(fileURL: freshInputURL)
        let canonical = URL(fileURLWithPath: loaded.fileURL.path)
        let documentId = registerURL(canonical)
        let wireFp = Self.wireFingerprint(from: loaded.fingerprint)
        let redacted = HostRecentLedgerStore.redactPath(for: canonical)
        let openedAt = HostStoragePaths.iso8601UTCString()
        let displayName = canonical.lastPathComponent
        let openedEvent = WireDocumentOpened(documentId: documentId, displayName: displayName, redactedPath: redacted, openedAt: openedAt, via: via)
        try recentLedgerStore.recordOpen(entryId: documentId, displayName: displayName, redactedPath: redacted, openedAt: openedAt, fileURL: canonical)
        return OpenedDocumentSession(
            documentId: documentId, fileURL: canonical, displayName: displayName, redactedPath: redacted,
            openedAt: openedAt, markdown: loaded.markdown, fingerprint: wireFp, docFingerprint: loaded.fingerprint, openedEvent: openedEvent
        )
    }

    func documentID(for fileURL: URL) -> String? {
        let path = fileURL.standardizedFileURL.resolvingSymlinksInPath().path
        lock.lock(); defer { lock.unlock() }
        return pathToID[path]
    }

    func loadDocument(documentId: String) throws -> [String: Any] {
        guard let url = url(for: documentId) else {
            throw HostBridgeError(code: "E_DOCUMENT_NOT_FOUND", message: "Unknown documentId: \(documentId)")
        }
        let loaded = try MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path))
        let fp = Self.wireFingerprint(from: loaded.fingerprint)
        return ["documentId": documentId, "text": loaded.markdown, "fingerprint": ["mtimeMs": fp.mtimeMs, "byteSize": fp.byteSize]]
    }

    func saveDocument(rawRequest: [String: Any]) -> WireSaveResult {
        let check = WireFormatCodec.validate(kind: .saveRequest, value: rawRequest)
        let fallbackDocId = (rawRequest["documentId"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "unknown"
        guard check.ok,
              let data = try? JSONSerialization.data(withJSONObject: rawRequest, options: []),
              let req = try? JSONDecoder().decode(WireSaveRequest.self, from: data) else {
            return Self.failure(fallbackDocId, .rejected, check.errors.joined(separator: "; "))
        }
        return saveEdit(documentId: req.documentId, expectedFingerprint: req.expectedFingerprint, edit: req.edit)
    }

    func saveEdit(documentId: String, expectedFingerprint: WireFingerprint, edit: WireDocumentEdit) -> WireSaveResult {
        guard let url = url(for: documentId) else { return Self.failure(documentId, .rejected, "Unknown documentId.") }
        do {
            let current = try MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path))
            guard Self.fingerprintsMatch(expectedFingerprint, Self.wireFingerprint(from: current.fingerprint)) else {
                return Self.failure(documentId, .conflict, MarkdownDocumentPolicyError.changedOnDisk.localizedDescription)
            }
            let updatedText = try Self.applyDocumentEdit(text: current.markdown, edit: edit)
            _ = try MarkdownDocumentPolicy.save(
                markdown: updatedText, to: URL(fileURLWithPath: url.path),
                expectedFingerprint: current.fingerprint, expectedMarkdown: current.markdown
            )
            // Fresh URL bypasses Foundation resource-value caching on the overwritten path.
            let reloaded = try MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path))
            return WireSaveResult(documentId: documentId, status: .saved, fingerprint: Self.wireFingerprint(from: reloaded.fingerprint), message: nil)
        } catch let err as MarkdownDocumentPolicyError where err == .changedOnDisk {
            return Self.failure(documentId, .conflict, err.localizedDescription)
        } catch {
            return Self.failure(documentId, .rejected, error.localizedDescription)
        }
    }

    func applyDiagramPatch(documentId: String, expectedFingerprint: WireFingerprint, rawPatch: [String: Any]) -> WireSaveResult {
        let check = WireFormatCodec.validate(kind: .sourcePatch, value: rawPatch)
        guard check.ok, let fenceIndex = (rawPatch["fenceIndex"] as? NSNumber)?.intValue else {
            return Self.failure(documentId, .rejected, check.errors.joined(separator: "; "))
        }
        guard let url = url(for: documentId) else { return Self.failure(documentId, .rejected, "Unknown documentId.") }
        do {
            let current = try MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: url.path))
            guard Self.fingerprintsMatch(expectedFingerprint, Self.wireFingerprint(from: current.fingerprint)) else {
                return Self.failure(documentId, .conflict, MarkdownDocumentPolicyError.changedOnDisk.localizedDescription)
            }
            let edit = try Self.diagramPatchToDocumentEdit(
                markdown: current.markdown, fenceIndex: fenceIndex,
                sourcePatchDict: rawPatch["source"] as? [String: Any], mallardPatch: rawPatch["mallard"] as? [String: Any]
            )
            return saveEdit(documentId: documentId, expectedFingerprint: expectedFingerprint, edit: edit)
        } catch {
            return Self.failure(documentId, .rejected, error.localizedDescription)
        }
    }

    func dispatchBridgeRequest(type: String, payload: [String: Any]) throws -> [String: Any] {
        switch type {
        case "loadDocument":
            guard let docId = payload["documentId"] as? String, !docId.isEmpty else {
                throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "missing documentId")
            }
            return try loadDocument(documentId: docId)
        case "saveDocument":
            return try Self.encodeToDictionary(saveDocument(rawRequest: payload))
        case "applyDiagramPatch":
            guard let docId = payload["documentId"] as? String, !docId.isEmpty,
                  let fpObj = payload["expectedFingerprint"],
                  let fpData = try? JSONSerialization.data(withJSONObject: fpObj, options: []),
                  let fp = try? JSONDecoder().decode(WireFingerprint.self, from: fpData),
                  let patch = payload["patch"] as? [String: Any] else {
                throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "invalid applyDiagramPatch payload")
            }
            return try Self.encodeToDictionary(applyDiagramPatch(documentId: docId, expectedFingerprint: fp, rawPatch: patch))
        case "appData":
            return try appDataStore.handleRequest(payload)
        case "recentLedger":
            return try Self.encodeToDictionary(recentLedgerStore.snapshot())
        case "triggerMutexStatus":
            let st = TriggerMutexManager.shared.currentStatus()
            var dict: [String: Any] = ["mutexName": st.mutexName, "acquired": st.acquired]
            if let pid = st.holderPid { dict["holderPid"] = pid }
            if let bid = st.holderBundleId { dict["holderBundleId"] = bid }
            if let pname = st.holderProductName { dict["holderProductName"] = pname }
            return dict
        default:
            throw HostBridgeError(code: "E_BRIDGE_NO_HANDLER", message: "Unknown bridge request: \(type)")
        }
    }

    static func wireFingerprint(from fp: MarkdownDocumentFingerprint) -> WireFingerprint {
        let ms = max(0, ((fp.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000.0).rounded())
        return WireFingerprint(mtimeMs: ms, byteSize: max(0, fp.fileSize))
    }

    static func fingerprintsMatch(_ lhs: WireFingerprint, _ rhs: WireFingerprint) -> Bool {
        lhs.byteSize == rhs.byteSize && abs(lhs.mtimeMs - rhs.mtimeMs) < 0.001
    }

    static func applyDocumentEdit(text: String, edit: WireDocumentEdit) throws -> String {
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        var lines = normalized.components(separatedBy: "\n")
        let startIndex = edit.startLine - 1, endIndex = edit.endLine - 1
        guard edit.startLine >= 1, edit.endLine >= edit.startLine, startIndex <= lines.count, endIndex <= lines.count else {
            throw HostBridgeError(code: "E_INVALID_EDIT", message: "Line range [\(edit.startLine), \(edit.endLine)) out of bounds for \(lines.count) lines.")
        }
        lines.replaceSubrange(startIndex..<endIndex, with: edit.lines.flatMap { $0.components(separatedBy: "\n") })
        return lines.joined(separator: "\n")
    }

    static func evaluateSaveProbe(
        text: String, edit: WireDocumentEdit, expectedFingerprint: WireFingerprint, diskFingerprint: WireFingerprint
    ) -> (status: WireSaveStatus, text: String) {
        guard fingerprintsMatch(expectedFingerprint, diskFingerprint) else { return (.conflict, text) }
        guard let nextText = try? applyDocumentEdit(text: text, edit: edit),
              Data(nextText.utf8).count <= MarkdownDocumentPolicy.maximumByteCount else { return (.rejected, text) }
        return (.saved, nextText)
    }

    static func extractDiagramFences(from markdown: String) -> [ExtractedDiagramFence] {
        let lines = markdown.components(separatedBy: "\n")
        var result: [ExtractedDiagramFence] = []
        var i = 0
        while i < lines.count {
            if let open = parseFenceOpen(lines[i]) {
                var j = i + 1
                while j < lines.count {
                    let trimmed = lines[j].trimmingCharacters(in: .whitespaces)
                    if trimmed.hasPrefix(open.marker), trimmed.allSatisfy({ $0 == open.marker.first }) { break }
                    j += 1
                }
                if open.info == "mermaid" || open.info == "mallard" {
                    let body = lines[(i + 1)..<min(j, lines.count)].joined(separator: "\n")
                    result.append(ExtractedDiagramFence(index: result.count, lang: open.info, startLine: i + 1, endLine: j + 1, source: body))
                }
                i = j + 1
            } else { i += 1 }
        }
        return result
    }

    private static func diagramPatchToDocumentEdit(
        markdown: String, fenceIndex: Int, sourcePatchDict: [String: Any]?, mallardPatch: [String: Any]?
    ) throws -> WireDocumentEdit {
        let fences = extractDiagramFences(from: markdown)
        guard fenceIndex >= 0, fenceIndex < fences.count else {
            throw HostBridgeError(code: "E_FENCE_OUT_OF_RANGE", message: "Fence index \(fenceIndex) out of range.")
        }
        let fence = fences[fenceIndex]
        let docLines = markdown.components(separatedBy: "\n")
        let origFenceLines = Array(docLines[fence.startLine..<(fence.endLine - 1)])
        var nextFenceLines = origFenceLines
        if let sourcePatchDict {
            let data = try JSONSerialization.data(withJSONObject: sourcePatchDict, options: [])
            let relEdit = try JSONDecoder().decode(WireDocumentEdit.self, from: data)
            let startIdx = relEdit.startLine - 1, endIdx = relEdit.endLine - 1
            guard startIdx >= 0, endIdx >= startIdx, endIdx <= origFenceLines.count else {
                throw HostBridgeError(code: "E_INVALID_PATCH", message: "Patch range escapes fence boundaries.")
            }
            nextFenceLines.replaceSubrange(startIdx..<endIdx, with: relEdit.lines.flatMap { $0.components(separatedBy: "\n") })
        }
        if let mallardPatch { nextFenceLines = mergeMallardHeaderLines(nextFenceLines, patch: mallardPatch) }
        return WireDocumentEdit(startLine: fence.startLine + 1, endLine: fence.endLine, lines: nextFenceLines)
    }

    private static func mergeMallardHeaderLines(_ lines: [String], patch: [String: Any]) -> [String] {
        var existing: [String: Any] = [:]
        var bodyStart = 0
        if lines.first?.trimmingCharacters(in: .whitespaces) == "---",
           let endIdx = lines.dropFirst().firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == "---" }) {
            bodyStart = endIdx + 1
            for line in lines[1..<endIdx] {
                if let colon = line.firstIndex(of: ":") {
                    let key = line[..<colon].trimmingCharacters(in: .whitespaces)
                    let val = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                    if key != "mallard", !key.isEmpty { existing[key] = val }
                }
            }
        }
        var header = ["---", "mallard:"] + renderSimpleYAML(patch, indent: 2)
        for (k, v) in existing.sorted(by: { $0.key < $1.key }) { header.append("\(k): \(v)") }
        header.append("---")
        header.append(contentsOf: lines.dropFirst(bodyStart))
        return header
    }

    private static func renderSimpleYAML(_ dict: [String: Any], indent: Int) -> [String] {
        var out: [String] = []
        let pad = String(repeating: " ", count: indent)
        for key in dict.keys.sorted() {
            let value = dict[key]
            if value is NSNull { continue }
            if let sub = value as? [String: Any] {
                out.append("\(pad)\(key):")
                out.append(contentsOf: renderSimpleYAML(sub, indent: indent + 2))
            } else if let arr = value as? [Any] {
                out.append("\(pad)\(key): [\(arr.map { "\($0)" }.joined(separator: ", "))]")
            } else if let str = value as? String {
                out.append("\(pad)\(key): \(str)")
            } else if let val = value {
                out.append("\(pad)\(key): \(val)")
            }
        }
        return out
    }

    private static func parseFenceOpen(_ line: String) -> (marker: String, info: String)? {
        guard let first = line.first, first == "`" || first == "~" else { return nil }
        let markerCount = line.prefix(while: { $0 == first }).count
        guard markerCount >= 3 else { return nil }
        let rawInfo = String(line.dropFirst(markerCount))
        if first == "`" && rawInfo.contains("`") { return nil }
        return (String(repeating: first, count: markerCount), rawInfo.trimmingCharacters(in: .whitespaces))
    }

    private func registerURL(_ url: URL) -> String {
        let path = url.path
        lock.lock(); defer { lock.unlock() }
        if let existing = pathToID[path] { return existing }
        nextSequence += 1
        let docId = "doc-\(nextSequence)"
        pathToID[path] = docId
        idToURL[docId] = url
        return docId
    }

    private func url(for documentId: String) -> URL? { lock.lock(); defer { lock.unlock() }; return idToURL[documentId] }
    private static func failure(_ id: String, _ status: WireSaveStatus, _ message: String) -> WireSaveResult {
        WireSaveResult(documentId: id, status: status, fingerprint: nil, message: message)
    }

    private static func encodeToDictionary<T: Encodable>(_ value: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        guard let dict = try JSONSerialization.jsonObject(with: data, options: []) as? [String: Any] else {
            throw HostBridgeError(code: "E_BRIDGE_INVALID", message: "Failed to serialize bridge payload.")
        }
        return dict
    }
}
