import AppKit
import UniformTypeIdentifiers
import WebKit

@MainActor
protocol PreviewPanelBridgeHost: AnyObject {
    var windowID: UUID { get }
    var sessionID: UUID { get }
    var launchKind: ShellLaunchKind { get }
    var revision: UInt64 { get }
    var seq: UInt64 { get }
    var shellCapabilities: ShellCapabilitiesV2 { get }
    var registry: PreviewWindowRegistry? { get }
    var webView: WKWebView { get }
    var panel: PreviewPanelWindow { get }
    var documentBridge: DocumentBridgeService { get }
    var shellLoaded: Bool { get }
    var isMarkdownNavigationMode: Bool { get }
    var isDisposed: Bool { get }
    var currentDocumentID: String? { get }
    var currentURL: URL? { get }
    var currentMarkdown: String? { get }
    var currentWireFingerprint: WireFingerprint? { get }
    var currentRedactedPath: String? { get }
    var widthTierIndex: Int { get }
    var actualLogicalWidth: Int { get }
    var backgroundMode: MarkdownRenderer.BackgroundMode { get }
    var pinned: Bool { get }
    var isEditing: Bool { get }
    var isDirty: Bool { get }
    var isSaving: Bool { get }
    var modalDepth: Int { get set }
    var saveCopyStore: SaveCopySessionStore { get }
    var requestCache: ShellRequestCache { get }

    func advanceSeq() -> UInt64
    func updateEditingState(editing: Bool, dirty: Bool, saving: Bool)
    func adjustWidthTier(by delta: Int, syncWeb: Bool)
    func toggleBackgroundMode(syncWeb: Bool)
    func refreshAfterExternalOrBridgeSave(at url: URL)
}

@MainActor
final class PreviewPanelBridgeRouter: NSObject, WKScriptMessageHandler {
    private weak var host: PreviewPanelBridgeHost?

    init(host: PreviewPanelBridgeHost) {
        self.host = host
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let host, !host.isDisposed else { return }
        guard Self.isAuthorizedMessage(message, expectedWebView: host.webView) else {
            return
        }
        let body = message.body
        Task { @MainActor in
            self.handleRawBody(body)
        }
    }

    static func isAuthorizedMessage(_ message: WKScriptMessage, expectedWebView: WKWebView) -> Bool {
        guard message.webView === expectedWebView else { return false }
        guard message.frameInfo.isMainFrame else { return false }
        if let url = message.frameInfo.request.url {
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == WebBundleSchemeHandler.scheme {
                return url.host?.lowercased() == WebBundleSchemeHandler.bundleHost
            }
            return scheme == "about"
        }
        return true
    }

    func deliverOpenedSession(_ session: OpenedDocumentSession) {
        guard let host, host.shellLoaded, !host.isDisposed else { return }
        emitShellEvent("fastmd://shell-state", payload: currentShellStateDictionary())
        emitShellEvent("fastmd://host-capabilities", payload: currentCapabilitiesDictionary())
    }

    func emitShellState() {
        emitShellEvent("fastmd://shell-state", payload: currentShellStateDictionary())
    }

    func emitShellEvent(_ eventName: String, payload: [String: Any]) {
        guard let host, host.shellLoaded, !host.isDisposed else { return }
        let json = ShellBridgeScript.jsonStringLiteral(for: payload)
        let escapedEvent = eventName.replacingOccurrences(of: "\"", with: "\\\"")
        let script = "window.__FASTMD_MACOS_BRIDGE__ && window.__FASTMD_MACOS_BRIDGE__.dispatchEvent(\"\(escapedEvent)\", \(json));"
        host.webView.evaluateJavaScript(script, completionHandler: nil)
    }

    func currentBootstrapDictionary() -> [String: Any] {
        guard let host else { return [:] }
        return [
            "shellVersion": ShellV2Codec.shellVersion,
            "sessionId": host.sessionID.uuidString.lowercased(),
            "revision": host.revision,
            "seq": host.seq,
            "launchKind": host.launchKind.rawValue,
            "capabilities": host.shellCapabilities.toDictionary(),
            "shellState": currentShellStateDictionary(),
            "hostCapabilities": currentCapabilitiesDictionary(),
        ]
    }

    func currentShellStateDictionary() -> [String: Any] {
        guard let host else { return [:] }
        var dict: [String: Any] = [
            "sessionId": host.sessionID.uuidString.lowercased(),
            "seq": host.seq,
            "revision": host.revision,
            "writable": host.currentDocumentID != nil,
            "documentTitle": host.currentURL?.lastPathComponent ?? RuntimeLogger.productName,
            "markdown": host.currentMarkdown ?? "",
            "contentBaseUrl": LocalAssetSchemeHandler.documentBaseURL.absoluteString,
            "widthTiers": MarkdownRenderer.widthTiers,
            "selectedWidthTierIndex": host.widthTierIndex,
            "backgroundMode": host.backgroundMode.rawValue,
            "pinned": host.pinned,
        ]
        if let docId = host.currentDocumentID { dict["documentId"] = docId }
        if let redacted = host.currentRedactedPath { dict["sourceDocumentPath"] = redacted }
        if let fp = host.currentWireFingerprint {
            dict["fingerprint"] = ["mtimeMs": fp.mtimeMs, "byteSize": fp.byteSize]
        }
        return dict
    }

    func currentCapabilitiesDictionary() -> [String: Any] {
        guard let host else { return [:] }
        let mutex = TriggerMutexManager.shared.currentStatus()
        return [
            "platformId": "macos",
            "runtimeMode": "desktop",
            "previewWindowPositioning": true,
            "globalShortcutRegistered": mutex.acquired,
            "closeOnBlurEnabled": true,
            "canPersistPreviewEdits": host.currentDocumentID != nil,
            "windowDragSupported": true,
        ]
    }

    /// Direct command entry point usable both by WKScriptMessageHandler and unit tests.
    func dispatchV2Command(
        command: String,
        rawRequest: [String: Any],
        completion: @escaping @MainActor ([String: Any]) -> Void
    ) {
        guard let host, !host.isDisposed else {
            let id = ShellV2Codec.extractRequestID(from: rawRequest)
            completion(ShellV2Codec.errorReply(id: id, code: .stale))
            return
        }

        let reqID = ShellV2Codec.extractRequestID(from: rawRequest)
        let fingerprint = ShellV2Codec.requestFingerprint(command: command, raw: rawRequest)

        switch host.requestCache.lookup(id: reqID, fingerprint: fingerprint) {
        case .hit(let cached):
            completion(cached)
            return
        case .argumentMismatch:
            completion(ShellV2Codec.errorReply(id: reqID, code: .invalid))
            return
        case .miss:
            break
        }

        let parsed: ParsedShellCommand
        switch ShellV2Codec.parse(command: command, raw: rawRequest) {
        case .success(let value):
            parsed = value
        case .failure(let err):
            completion(ShellV2Codec.errorReply(id: reqID, code: err))
            return
        }

        let env = parsed.envelope
        guard env.sessionId.lowercased() == host.sessionID.uuidString.lowercased(),
              env.revision == host.revision
        else {
            completion(ShellV2Codec.errorReply(id: env.id, code: .stale))
            return
        }

        let finish: @MainActor ([String: Any]) -> Void = { [weak host] reply in
            host?.requestCache.store(id: env.id, fingerprint: fingerprint, reply: reply)
            completion(reply)
        }

        switch parsed {
        case .readerReady(_, let clientSeq):
            let accepted = clientSeq <= host.seq
            finish(ShellV2Codec.okReply(id: env.id, value: ["seq": host.seq, "accepted": accepted]))

        case .setEditingState(_, let editing, let dirty, let saving):
            host.updateEditingState(editing: editing, dirty: dirty, saving: saving)
            let nextSeq = host.advanceSeq()
            finish(ShellV2Codec.okReply(id: env.id, value: ["seq": nextSeq, "accepted": true]))

        case .requestPreviewClose(_, let reason):
            let accepted: Bool
            if let registry = host.registry {
                accepted = registry.dismiss(id: host.windowID, reason: reason, force: false)
            } else {
                accepted = false
            }
            let nextSeq = host.advanceSeq()
            finish(ShellV2Codec.okReply(id: env.id, value: ["seq": nextSeq, "accepted": accepted]))

        case .setPinned(_, let desired):
            guard let registry = host.registry else {
                finish(ShellV2Codec.errorReply(id: env.id, code: .unsupported))
                return
            }
            switch registry.setPinned(id: host.windowID, pinned: desired) {
            case .success(let ack):
                finish(ShellV2Codec.okReply(id: env.id, value: ["pinned": ack.pinned, "seq": ack.seq]))
            case .failure(let code):
                finish(ShellV2Codec.errorReply(id: env.id, code: code))
            }

        case .openNestedMarkdown(_, let documentId, let rawHref):
            guard let registry = host.registry else {
                finish(ShellV2Codec.errorReply(id: env.id, code: .unsupported))
                return
            }
            switch registry.openNested(
                from: host.windowID,
                rawHref: rawHref,
                sourceDocumentId: documentId,
                sourceRevision: env.revision
            ) {
            case .success:
                finish(ShellV2Codec.okReply(id: env.id, value: ["opened": true]))
            case .failure(let code):
                finish(ShellV2Codec.errorReply(id: env.id, code: code))
            }

        case .adjustWidthTier(_, let delta):
            guard !host.isEditing && !host.isSaving else {
                finish(ShellV2Codec.errorReply(id: env.id, code: .busy))
                return
            }
            host.adjustWidthTier(by: delta, syncWeb: false)
            let nextSeq = host.advanceSeq()
            finish(ShellV2Codec.okReply(id: env.id, value: [
                "seq": nextSeq,
                "selectedWidthTierIndex": host.widthTierIndex,
                "actualWidth": host.actualLogicalWidth,
                "backgroundMode": host.backgroundMode.rawValue,
            ]))

        case .toggleBackgroundMode:
            guard !host.isEditing && !host.isSaving else {
                finish(ShellV2Codec.errorReply(id: env.id, code: .busy))
                return
            }
            host.toggleBackgroundMode(syncWeb: false)
            let nextSeq = host.advanceSeq()
            finish(ShellV2Codec.okReply(id: env.id, value: [
                "seq": nextSeq,
                "selectedWidthTierIndex": host.widthTierIndex,
                "actualWidth": host.actualLogicalWidth,
                "backgroundMode": host.backgroundMode.rawValue,
            ]))

        case .saveCopy(_, let ticket, let suggestedName, let mediaType, let offset, let bytes, let isFinal):
            handleSaveCopy(
                env: env,
                ticket: ticket,
                suggestedName: suggestedName,
                mediaType: mediaType,
                offset: offset,
                bytes: bytes,
                isFinal: isFinal,
                finish: finish
            )
        }
    }

    private func handleSaveCopy(
        env: ShellRequestEnvelope,
        ticket: String,
        suggestedName: String,
        mediaType: String,
        offset: Int,
        bytes: Data,
        isFinal: Bool,
        finish: @escaping @MainActor ([String: Any]) -> Void
    ) {
        guard let host else {
            finish(ShellV2Codec.errorReply(id: env.id, code: .stale))
            return
        }
        let stagedResult = host.saveCopyStore.appendChunk(
            ticket: ticket,
            revision: env.revision,
            suggestedName: suggestedName,
            mediaType: mediaType,
            offset: offset,
            bytes: bytes,
            isFinal: isFinal
        )
        switch stagedResult {
        case .failure(let code):
            finish(ShellV2Codec.errorReply(id: env.id, code: code))
        case .success(nil):
            finish(ShellV2Codec.okReply(id: env.id, value: ["outcome": "staged"]))
        case .success(let payload?):
            guard let presenter = host.registry?.saveCopyPresenter else {
                finish(ShellV2Codec.errorReply(id: env.id, code: .unsupported))
                return
            }
            host.modalDepth += 1
            let expectedSession = host.sessionID
            let expectedRevision = env.revision
            presenter.presentSavePanel(
                attachedTo: host.panel,
                suggestedFilename: payload.suggestedFilename,
                mediaType: payload.mediaType,
                initialDirectory: host.currentURL?.deletingLastPathComponent()
            ) { [weak host] outcome in
                guard let host else {
                    finish(ShellV2Codec.errorReply(id: env.id, code: .stale))
                    return
                }
                host.modalDepth = max(0, host.modalDepth - 1)
                guard !host.isDisposed, host.sessionID == expectedSession, host.revision == expectedRevision else {
                    finish(ShellV2Codec.errorReply(id: env.id, code: .stale))
                    return
                }
                switch outcome {
                case .cancelled:
                    finish(ShellV2Codec.okReply(id: env.id, value: ["outcome": "cancelled"]))
                case .selected(let destURL):
                    switch SaveCopyService.writeAtomically(
                        payload: payload,
                        to: destURL,
                        sourceDocumentURL: host.currentURL
                    ) {
                    case .success:
                        finish(ShellV2Codec.okReply(id: env.id, value: ["outcome": "saved", "savedPath": destURL.path]))
                    case .failure(let code):
                        finish(ShellV2Codec.errorReply(id: env.id, code: code))
                    }
                }
            }
        }
    }

    private func handleRawBody(_ rawBody: Any) {
        guard let host, !host.isDisposed, host.isMarkdownNavigationMode else { return }
        guard let body = rawBody as? [String: Any] else { return }
        let invokeID = body["invokeId"] as? String ?? ""

        if let channel = body["channel"] as? String, channel == "bridgeInvoke",
           let rawMsg = body["message"] as? [String: Any] {
            handleBridgeEnvelope(rawMsg, invokeID: invokeID)
            return
        }

        if let channel = body["channel"] as? String, channel == "hostCommand",
           let command = body["command"] as? String {
            let args = body["args"] as? [String: Any] ?? [:]
            handleHostCommand(command, args: args, invokeID: invokeID)
            return
        }

        if (body["v"] as? NSNumber)?.intValue == 1 {
            handleBridgeEnvelope(body, invokeID: invokeID)
        }
    }

    private func handleHostCommand(_ command: String, args: [String: Any], invokeID: String) {
        guard let host, !host.isDisposed else { return }
        switch command {
        case "bootstrap_shell":
            resolveShellInvoke(id: invokeID, ok: true, result: currentBootstrapDictionary())

        case "reader_ready", "set_editing_state", "request_preview_close", "set_pinned",
             "open_nested_markdown", "save_copy", "adjust_width_tier", "toggle_background_mode":
            if let reqObj = args["request"] as? [String: Any] {
                dispatchV2Command(command: command, rawRequest: reqObj) { [weak self] reply in
                    self?.resolveShellInvoke(id: invokeID, ok: true, result: reply)
                }
            } else {
                let errReply = ShellV2Codec.errorReply(id: ShellV2Codec.fallbackRequestID, code: .invalid)
                resolveShellInvoke(id: invokeID, ok: true, result: errReply)
            }

        case "start_preview_window_drag":
            if let event = NSApp.currentEvent {
                host.panel.performDrag(with: event)
            }
            resolveShellInvoke(id: invokeID, ok: true, result: nil)

        case "apply_diagram_patch":
            handleApplyDiagramPatch(args: args, invokeID: invokeID)

        case "get_entitlement":
            Task { @MainActor [weak self] in
                let status = await StoreKitEntitlementService.shared.currentStatus()
                self?.resolveShellInvoke(id: invokeID, ok: true, result: status)
            }

        case "purchase_product":
            let productId = args["productId"] as? String ?? ""
            Task { @MainActor [weak self] in
                let status = await StoreKitEntitlementService.shared.purchase(productId: productId)
                self?.resolveShellInvoke(id: invokeID, ok: true, result: status)
            }

        case "restore_purchases":
            Task { @MainActor [weak self] in
                let status = await StoreKitEntitlementService.shared.restore()
                self?.resolveShellInvoke(id: invokeID, ok: true, result: status)
            }

        case "export_pdf":
            handleExportPdf(args: args, invokeID: invokeID)

        case "read_local_asset":
            handleReadLocalAsset(args: args, invokeID: invokeID)

        case "reveal_in_file_manager":
            handleRevealInFileManager(args: args, invokeID: invokeID)

        default:
            resolveShellInvoke(id: invokeID, ok: false, result: nil, errorMessage: "Unknown host command: \(command)")
        }
    }

    private func handleExportPdf(args: [String: Any], invokeID: String) {
        guard let host, !host.isDisposed else {
            resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false, "outcome": "error", "message": "Preview window is unavailable."])
            return
        }
        let html = args["html"] as? String ?? ""
        let suggested = (args["suggestedName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let filename = (suggested?.isEmpty == false ? suggested! : "document.pdf")
        let router = self
        PdfExportService.renderPDF(html: html, fallbackWebView: host.webView) { [weak router, weak host] result in
            guard let router, let host, !host.isDisposed else { return }
            switch result {
            case .failure(let err):
                router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false, "outcome": "error", "message": err.localizedDescription])
            case .success(let pdfData):
                guard let presenter = host.registry?.saveCopyPresenter else {
                    router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false, "outcome": "error", "message": "Save dialog is unavailable."])
                    return
                }
                let staged = host.saveCopyStore.appendChunk(
                    ticket: UUID().uuidString,
                    revision: host.revision,
                    suggestedName: filename,
                    mediaType: "application/pdf",
                    offset: 0,
                    bytes: pdfData,
                    isFinal: true
                )
                guard case .success(let payload?) = staged else {
                    router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false, "outcome": "error", "message": "Could not stage PDF data."])
                    return
                }
                host.modalDepth += 1
                presenter.presentSavePanel(
                    attachedTo: host.panel,
                    suggestedFilename: payload.suggestedFilename,
                    mediaType: payload.mediaType,
                    initialDirectory: host.currentURL?.deletingLastPathComponent()
                ) { [weak router, weak host] outcome in
                    host?.modalDepth = max(0, (host?.modalDepth ?? 1) - 1)
                    guard let router, let host, !host.isDisposed else { return }
                    switch outcome {
                    case .cancelled:
                        router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": true, "outcome": "cancelled"])
                    case .selected(let destURL):
                        switch SaveCopyService.writeAtomically(
                            payload: payload,
                            to: destURL,
                            sourceDocumentURL: host.currentURL
                        ) {
                        case .success:
                            router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": true, "outcome": "saved", "savedPath": destURL.path])
                        case .failure(let code):
                            router.resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false, "outcome": "error", "message": "Failed to write PDF (\(code.rawValue))."])
                        }
                    }
                }
            }
        }
    }

    private func handleReadLocalAsset(args: [String: Any], invokeID: String) {
        guard let host, !host.isDisposed,
              let docURL = host.currentURL,
              let rawRel = args["relativePath"] as? String,
              !rawRel.isEmpty,
              !rawRel.contains(".."),
              !rawRel.hasPrefix("/")
        else {
            resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false])
            return
        }
        let maxBytes = min(max((args["limit"] as? Int) ?? 2_000_001, 1), 4_000_000)
        let root = docURL.deletingLastPathComponent().standardizedFileURL.resolvingSymlinksInPath()
        let cleaned = rawRel.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let candidate = root.appendingPathComponent(cleaned).standardizedFileURL.resolvingSymlinksInPath()
        let rootPrefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        guard candidate.path.hasPrefix(rootPrefix),
              let values = try? candidate.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize <= maxBytes,
              let data = try? Data(contentsOf: candidate, options: .mappedIfSafe),
              data.count <= maxBytes
        else {
            resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false])
            return
        }
        let mime = UTType(filenameExtension: candidate.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        resolveShellInvoke(id: invokeID, ok: true, result: [
            "ok": true,
            "base64": data.base64EncodedString(),
            "mediaType": mime,
        ])
    }

    private func handleRevealInFileManager(args: [String: Any], invokeID: String) {
        guard let path = args["path"] as? String, !path.isEmpty else {
            resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false])
            return
        }
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard FileManager.default.fileExists(atPath: url.path) else {
            resolveShellInvoke(id: invokeID, ok: true, result: ["ok": false])
            return
        }
        NSWorkspace.shared.activateFileViewerSelecting([url])
        resolveShellInvoke(id: invokeID, ok: true, result: ["ok": true])
    }

    private func handleApplyDiagramPatch(args: [String: Any], invokeID: String) {
        guard let host else { return }
        guard let docId = args["documentId"] as? String,
              docId == host.currentDocumentID,
              let fpObj = args["expectedFingerprint"],
              let fpData = try? JSONSerialization.data(withJSONObject: fpObj, options: []),
              let fp = try? JSONDecoder().decode(WireFingerprint.self, from: fpData),
              let patch = args["patch"] as? [String: Any]
        else {
            resolveShellInvoke(id: invokeID, ok: false, result: nil, errorMessage: "Invalid apply_diagram_patch arguments.")
            return
        }
        let saveRes = host.documentBridge.applyDiagramPatch(documentId: docId, expectedFingerprint: fp, rawPatch: patch)
        if saveRes.status == .saved, let docURL = host.currentURL {
            host.refreshAfterExternalOrBridgeSave(at: docURL)
        }
        var out: [String: Any] = ["documentId": saveRes.documentId, "status": saveRes.status.rawValue]
        if let rfp = saveRes.fingerprint {
            out["fingerprint"] = ["mtimeMs": rfp.mtimeMs, "byteSize": rfp.byteSize]
        }
        if let msg = saveRes.message { out["message"] = msg }
        resolveShellInvoke(id: invokeID, ok: true, result: out)
    }

    private func handleBridgeEnvelope(_ rawMsg: [String: Any], invokeID: String) {
        guard let host, !host.isDisposed else { return }
        let check = WireFormatCodec.validate(kind: .bridgeMessage, value: rawMsg)
        guard check.ok,
              let msgID = rawMsg["id"] as? String,
              let kind = rawMsg["kind"] as? String,
              let type = rawMsg["type"] as? String,
              let payload = rawMsg["payload"] as? [String: Any]
        else {
            if !invokeID.isEmpty {
                resolveShellInvoke(id: invokeID, ok: false, result: nil, errorMessage: check.errors.joined(separator: "; "))
            }
            return
        }

        let payloadCheck = WireFormatCodec.validateBridgePayload(kind: kind, type: type, payload: payload)
        guard payloadCheck.ok else {
            if !invokeID.isEmpty {
                resolveShellInvoke(id: invokeID, ok: false, result: nil, errorMessage: payloadCheck.errors.joined(separator: "; "))
            }
            return
        }

        if kind == "event" {
            if type == "editingStateChanged" {
                let editing = payload["editing"] as? Bool ?? false
                host.updateEditingState(editing: editing, dirty: editing, saving: false)
            } else if type == "previewCloseRequested" {
                _ = host.registry?.dismiss(id: host.windowID, reason: .escape, force: false)
            }
            if !invokeID.isEmpty { resolveShellInvoke(id: invokeID, ok: true, result: nil) }
            return
        }

        guard kind == "request" else { return }
        let responsePayload: [String: Any]
        do {
            // Enforce document ownership for session-scoped save/patch operations.
            if type == "saveDocument" || type == "applyDiagramPatch",
               let docId = payload["documentId"] as? String,
               let activeId = host.currentDocumentID,
               docId != activeId
            {
                throw HostBridgeError(code: "E_DOCUMENT_SCOPE", message: "Document does not belong to this window session.")
            }
            let result = try host.documentBridge.dispatchBridgeRequest(type: type, payload: payload)
            if (type == "saveDocument" || type == "applyDiagramPatch"),
               (result["status"] as? String) == "saved",
               let docURL = host.currentURL {
                host.refreshAfterExternalOrBridgeSave(at: docURL)
            }
            responsePayload = result
        } catch let err as HostBridgeError {
            responsePayload = ["__bridgeError": ["code": err.code, "message": err.message]]
        } catch {
            responsePayload = ["__bridgeError": ["code": "E_BRIDGE_FAILED", "message": error.localizedDescription]]
        }

        let reply: [String: Any] = [
            "v": 1,
            "id": msgID,
            "kind": "response",
            "type": type,
            "payload": responsePayload,
        ]
        if !invokeID.isEmpty {
            resolveShellInvoke(id: invokeID, ok: true, result: reply)
        } else {
            emitShellEvent("fastmd://bridge-message", payload: reply)
        }
    }

    private func resolveShellInvoke(id: String, ok: Bool, result: Any?, errorMessage: String? = nil) {
        guard let host, !host.isDisposed else { return }
        let escapedID = id.replacingOccurrences(of: "\"", with: "\\\"")
        let resultJSON = result.map { ShellBridgeScript.jsonStringLiteral(for: $0) } ?? "null"
        let errLiteral = (errorMessage ?? "")
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
        let script = "window.__FASTMD_MACOS_BRIDGE__ && window.__FASTMD_MACOS_BRIDGE__.resolveInvoke(\"\(escapedID)\", \(ok ? "true" : "false"), \(resultJSON), \"\(errLiteral)\");"
        host.webView.evaluateJavaScript(script, completionHandler: nil)
    }
}
