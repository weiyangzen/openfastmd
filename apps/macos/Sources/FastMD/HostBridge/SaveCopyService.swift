import AppKit
import CryptoKit
import Darwin
import Foundation
import UniformTypeIdentifiers

enum SaveCopyDialogOutcome: Sendable, Equatable {
    case selected(URL)
    case cancelled
}

@MainActor
protocol SaveCopyDialogPresenting: AnyObject {
    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    )
    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        initialDirectory: URL?,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    )
}

extension SaveCopyDialogPresenting {
    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        initialDirectory: URL?,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    ) {
        presentSavePanel(
            attachedTo: window,
            suggestedFilename: suggestedFilename,
            mediaType: mediaType,
            completion: completion
        )
    }
}

@MainActor
final class AppKitSaveCopyPresenter: SaveCopyDialogPresenting {
    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    ) {
        presentSavePanel(
            attachedTo: window,
            suggestedFilename: suggestedFilename,
            mediaType: mediaType,
            initialDirectory: nil,
            completion: completion
        )
    }

    func presentSavePanel(
        attachedTo window: NSWindow,
        suggestedFilename: String,
        mediaType: String,
        initialDirectory: URL?,
        completion: @escaping @MainActor (SaveCopyDialogOutcome) -> Void
    ) {
        // Default macOS Save panel to expanded folder browser so users can choose destination folders directly.
        if UserDefaults.standard.object(forKey: "NSNavPanelExpandedStateForSaveMode") == nil {
            UserDefaults.standard.set(true, forKey: "NSNavPanelExpandedStateForSaveMode")
        }
        if UserDefaults.standard.object(forKey: "NSNavPanelExpandedStateForSaveMode2") == nil {
            UserDefaults.standard.set(true, forKey: "NSNavPanelExpandedStateForSaveMode2")
        }

        let savePanel = NSSavePanel()
        savePanel.canCreateDirectories = true
        savePanel.isExtensionHidden = false
        savePanel.showsTagField = false
        savePanel.nameFieldStringValue = suggestedFilename
        let (title, prompt) = Self.dialogTitles(for: mediaType)
        savePanel.title = title
        savePanel.prompt = prompt
        savePanel.message = "Choose the destination folder and filename."
        if let dir = initialDirectory ?? FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first {
            savePanel.directoryURL = dir
        }
        if let contentType = SaveCopyService.contentType(for: mediaType) {
            savePanel.allowedContentTypes = [contentType]
        }

        NSApp.activate(ignoringOtherApps: true)
        if window.isVisible {
            window.makeKeyAndOrderFront(nil)
            savePanel.beginSheetModal(for: window) { response in
                Task { @MainActor in
                    if response == .OK, let url = savePanel.url {
                        completion(.selected(url))
                    } else {
                        completion(.cancelled)
                    }
                }
            }
        } else {
            savePanel.level = NSWindow.Level(rawValue: max(window.level.rawValue + 1, NSWindow.Level.modalPanel.rawValue))
            savePanel.begin { response in
                Task { @MainActor in
                    if response == .OK, let url = savePanel.url {
                        completion(.selected(url))
                    } else {
                        completion(.cancelled)
                    }
                }
            }
        }
    }

    private static func dialogTitles(for mediaType: String) -> (String, String) {
        switch mediaType.lowercased() {
        case "text/html": return ("Export HTML", "Export")
        case "application/pdf": return ("Export PDF", "Export")
        case "application/json": return ("Save Signed Envelope", "Save")
        default: return ("Save Copy", "Save")
        }
    }
}

struct StagedSaveCopyPayload: Sendable, Equatable {
    let ticket: String
    let revision: UInt64
    let suggestedFilename: String
    let mediaType: String
    let bytes: Data
    let sha256Hex: String
}

/// Manages bounded single-use `save_copy` chunk staging per window session.
final class SaveCopySessionStore {
    static let ticketTTLSeconds: TimeInterval = 60.0
    static let maxPayloadBytes = ShellV2Codec.maxCopyBytes
    static let maxActiveTickets = 4

    private struct TicketBuffer {
        let revision: UInt64
        let suggestedName: String
        let mediaType: String
        let createdAt: Date
        var data: Data
    }

    private var tickets: [String: TicketBuffer] = [:]
    private let clock: () -> Date

    init(clock: @escaping () -> Date = { Date() }) {
        self.clock = clock
    }

    func invalidateAll() {
        tickets.removeAll()
    }

    func invalidateForRevisionChange(newRevision: UInt64) {
        tickets = tickets.filter { $0.value.revision == newRevision }
    }

    func appendChunk(
        ticket: String,
        revision: UInt64,
        suggestedName: String,
        mediaType: String,
        offset: Int,
        bytes: Data,
        isFinal: Bool
    ) -> Result<StagedSaveCopyPayload?, ShellErrorCode> {
        let now = clock()
        pruneExpired(now: now)

        if let existing = tickets[ticket] {
            guard existing.revision == revision,
                  existing.suggestedName == suggestedName,
                  existing.mediaType == mediaType,
                  existing.data.count == offset
            else {
                tickets.removeValue(forKey: ticket)
                return .failure(.invalid)
            }
            if existing.data.count + bytes.count > Self.maxPayloadBytes {
                tickets.removeValue(forKey: ticket)
                return .failure(.tooLarge)
            }
            var updated = existing
            updated.data.append(bytes)
            if isFinal {
                tickets.removeValue(forKey: ticket)
                return .success(finalizePayload(ticket: ticket, buffer: updated))
            }
            tickets[ticket] = updated
            return .success(nil)
        }

        guard offset == 0 else {
            return .failure(.invalid)
        }
        guard bytes.count <= Self.maxPayloadBytes else {
            return .failure(.tooLarge)
        }
        if tickets.count >= Self.maxActiveTickets {
            return .failure(.busy)
        }

        let buffer = TicketBuffer(
            revision: revision,
            suggestedName: suggestedName,
            mediaType: mediaType,
            createdAt: now,
            data: bytes
        )
        if isFinal {
            return .success(finalizePayload(ticket: ticket, buffer: buffer))
        }
        tickets[ticket] = buffer
        return .success(nil)
    }

    private func pruneExpired(now: Date) {
        tickets = tickets.filter { now.timeIntervalSince($0.value.createdAt) <= Self.ticketTTLSeconds }
    }

    private func finalizePayload(ticket: String, buffer: TicketBuffer) -> StagedSaveCopyPayload {
        let filename = SaveCopyService.sanitizeFilename(
            suggestedName: buffer.suggestedName,
            mediaType: buffer.mediaType
        )
        let digest = SaveCopyService.sha256Hex(of: buffer.data)
        return StagedSaveCopyPayload(
            ticket: ticket,
            revision: buffer.revision,
            suggestedFilename: filename,
            mediaType: buffer.mediaType,
            bytes: buffer.data,
            sha256Hex: digest
        )
    }
}

enum SaveCopyService {
    private static let maxStemUTF8Bytes = 100
    private static let reservedDeviceRegex = try! NSRegularExpression(
        pattern: "^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\\.|$)",
        options: [.caseInsensitive]
    )

    static func sha256Hex(of data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    static func contentType(for mediaType: String) -> UTType? {
        switch mediaType.lowercased() {
        case "text/html": return .html
        case "text/markdown": return UTType(filenameExtension: "md") ?? .plainText
        case "text/plain": return .plainText
        case "image/svg+xml": return .svg
        case "application/pdf": return .pdf
        case "application/json": return .json
        default: return UTType(mimeType: mediaType)
        }
    }

    static func expectedExtension(for mediaType: String) -> String? {
        switch mediaType.lowercased() {
        case "text/html": return "html"
        case "text/markdown": return "md"
        case "text/plain": return "txt"
        case "image/svg+xml": return "svg"
        case "application/pdf": return "pdf"
        case "application/json": return "json"
        default: return nil
        }
    }

    static func sanitizeFilename(suggestedName: String, mediaType: String) -> String {
        let nfc = suggestedName.precomposedStringWithCanonicalMapping
        var cleanedScalars: [UnicodeScalar] = []
        cleanedScalars.reserveCapacity(nfc.unicodeScalars.count)
        for scalar in nfc.unicodeScalars {
            let v = scalar.value
            if v <= 0x1F || (v >= 0x7F && v <= 0x9F) || isBidiControl(v) {
                continue
            }
            if scalar == "/" || scalar == "\\" || scalar == ":" || scalar == "*"
                || scalar == "?" || scalar == "\"" || scalar == "<" || scalar == ">" || scalar == "|"
            {
                continue
            }
            cleanedScalars.append(scalar)
        }
        var cleaned = String(String.UnicodeScalarView(cleanedScalars))
        while cleaned.hasSuffix(".") || cleaned.hasSuffix(" ") {
            cleaned.removeLast()
        }
        while cleaned.hasPrefix(".") || cleaned.hasPrefix(" ") {
            cleaned.removeFirst()
        }

        let targetExt = expectedExtension(for: mediaType)
        var stem = cleaned
        if let targetExt, stem.lowercased().hasSuffix(".\(targetExt)") {
            stem = String(stem.dropLast(targetExt.count + 1))
        } else if let dotIdx = stem.lastIndex(of: "."), dotIdx > stem.startIndex {
            let maybeExt = String(stem[stem.index(after: dotIdx)...]).lowercased()
            if maybeExt == "md" || maybeExt == "markdown" || maybeExt == "html" || maybeExt == "htm" || maybeExt == "pdf" || maybeExt == "json" {
                stem = String(stem[..<dotIdx])
            }
        }

        while stem.hasSuffix(".") || stem.hasSuffix(" ") {
            stem.removeLast()
        }

        stem = truncateUTF8ScalarBoundary(stem, maxBytes: maxStemUTF8Bytes)
        while stem.hasSuffix(".") || stem.hasSuffix(" ") {
            stem.removeLast()
        }

        let nsStem = stem as NSString
        if stem.isEmpty || stem == "." || stem == ".."
            || reservedDeviceRegex.firstMatch(in: stem, range: NSRange(location: 0, length: nsStem.length)) != nil
        {
            stem = "document"
        }

        if let targetExt {
            return "\(stem).\(targetExt)"
        }
        return stem
    }

    /// Writes `payload.bytes` atomically via a sibling temporary file + `fsync` + atomic replace,
    /// rejecting any destination that resolves to `sourceDocumentURL` (even via symlinks/hardlinks).
    static func writeAtomically(
        payload: StagedSaveCopyPayload,
        to destinationURL: URL,
        sourceDocumentURL: URL?
    ) -> Result<Void, ShellErrorCode> {
        guard destinationURL.isFileURL else {
            return .failure(.invalid)
        }
        guard sha256Hex(of: payload.bytes) == payload.sha256Hex else {
            return .failure(.invalid)
        }

        let parentDir = destinationURL.deletingLastPathComponent().standardizedFileURL.resolvingSymlinksInPath()
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: parentDir.path, isDirectory: &isDir), isDir.boolValue else {
            return .failure(.io)
        }

        let resolvedDest = parentDir.appendingPathComponent(destinationURL.lastPathComponent)
        if let sourceDocumentURL, refersToSameFile(resolvedDest, sourceDocumentURL) {
            return .failure(.outsideRoot)
        }

        let tempName = ".\(resolvedDest.lastPathComponent).fastmd-copy-\(ProcessInfo.processInfo.processIdentifier)-\(UUID().uuidString)"
        let tempURL = parentDir.appendingPathComponent(tempName)

        do {
            let fd = open(tempURL.path, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW, 0o600)
            guard fd >= 0 else {
                return .failure(.io)
            }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            do {
                try handle.write(contentsOf: payload.bytes)
                try handle.synchronize()
                try handle.close()
            } catch {
                try? handle.close()
                try? FileManager.default.removeItem(at: tempURL)
                return .failure(.io)
            }

            // Re-check source collision immediately before atomic replace.
            if let sourceDocumentURL, refersToSameFile(resolvedDest, sourceDocumentURL) {
                try? FileManager.default.removeItem(at: tempURL)
                return .failure(.outsideRoot)
            }

            if rename(tempURL.path, resolvedDest.path) != 0 {
                try? FileManager.default.removeItem(at: tempURL)
                return .failure(.io)
            }

            let written = try Data(contentsOf: resolvedDest)
            guard written.count == payload.bytes.count, sha256Hex(of: written) == payload.sha256Hex else {
                return .failure(.io)
            }
            return .success(())
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            return .failure(.io)
        }
    }

    static func refersToSameFile(_ lhs: URL, _ rhs: URL) -> Bool {
        let lhsCanon = lhs.standardizedFileURL.resolvingSymlinksInPath()
        let rhsCanon = rhs.standardizedFileURL.resolvingSymlinksInPath()
        if lhsCanon.path == rhsCanon.path {
            return true
        }
        var stL = stat()
        var stR = stat()
        if stat(lhsCanon.path, &stL) == 0, stat(rhsCanon.path, &stR) == 0 {
            return stL.st_dev == stR.st_dev && stL.st_ino == stR.st_ino
        }
        return false
    }

    private static func truncateUTF8ScalarBoundary(_ input: String, maxBytes: Int) -> String {
        var out = ""
        var used = 0
        for scalar in input.unicodeScalars {
            let len = scalar.utf8.count
            if used + len > maxBytes {
                break
            }
            out.unicodeScalars.append(scalar)
            used += len
        }
        return out
    }

    private static func isBidiControl(_ v: UInt32) -> Bool {
        v == 0x061C || (v >= 0x200E && v <= 0x200F) || (v >= 0x202A && v <= 0x202E)
            || (v >= 0x2066 && v <= 0x2069) || v == 0xFEFF
    }
}
