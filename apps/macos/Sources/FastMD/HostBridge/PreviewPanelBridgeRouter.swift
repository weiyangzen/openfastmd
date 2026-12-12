import AppKit
import WebKit

@MainActor
protocol PreviewPanelBridgeHost: AnyObject {
    var webView: WKWebView { get }
    var panel: PreviewPanelWindow { get }
    var documentBridge: DocumentBridgeService { get }
    var shellLoaded: Bool { get }
    var isMarkdownNavigationMode: Bool { get }
    var currentDocumentID: String? { get }
    var currentURL: URL? { get }
    var currentMarkdown: String? { get }
    var currentWireFingerprint: WireFingerprint? { get }
    var currentRedactedPath: String? { get }
    var widthTierIndex: Int { get }
    var backgroundMode: MarkdownRenderer.BackgroundMode { get }
    var pinned: Bool { get }
    var isEditing: Bool { get }

    func updateEditingState(_ editing: Bool)
    func adjustWidthTier(by delta: Int, syncWeb: Bool)
    func toggleBackgroundMode(syncWeb: Bool)
    func setPinnedManually(_ pinned: Bool)
    func hide(force: Bool)
    func refreshAfterExternalOrBridgeSave(at url: URL)
}

@MainActor
final class PreviewPanelBridgeRouter: NSObject, WKScriptMessageHandler {
    private weak var host: PreviewPanelBridgeHost?

    init(host: PreviewPanelBridgeHost) {
        self.host = host
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        Task { @MainActor in
            self.handleMessage(message)
        }
    }

    func deliverOpenedSession(_ session: OpenedDocumentSession) {
        guard let host, host.shellLoaded else { return }
        emitShellEvent("fastmd://shell-state", payload: currentShellStateDictionary())
        emitShellEvent("fastmd://host-capabilities", payload: currentCapabilitiesDictionary())
        let openedDict: [String: Any] = [
            "v": 1,
            "id": "evt-\(Int(Date().timeIntervalSince1970 * 1000))",
            "kind": "event",
            "type": "documentOpened",
            "payload": [
                "documentId": session.openedEvent.documentId,
                "displayName": session.openedEvent.displayName,
                "redactedPath": session.openedEvent.redactedPath,
                "openedAt": session.openedEvent.openedAt,
                "via": session.openedEvent.via.rawValue,
            ],
        ]
        emitShellEvent("fastmd://bridge-message", payload: openedDict)
    }

    func emitShellState() {
        emitShellEvent("fastmd://shell-state", payload: currentShellStateDictionary())
    }

    func emitShellEvent(_ eventName: String, payload: [String: Any]) {
        guard let host, host.shellLoaded else { return }
        let json = ShellBridgeScript.jsonStringLiteral(for: payload)
        let escapedEvent = eventName.replacingOccurrences(of: "\"", with: "\\\"")
        let script = "window.__FASTMD_MACOS_BRIDGE__ && window.__FASTMD_MACOS_BRIDGE__.dispatchEvent(\"\(escapedEvent)\", \(json));"
        host.webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func currentShellStateDictionary() -> [String: Any] {
        guard let host else { return [:] }
        var dict: [String: Any] = [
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

    private func currentCapabilitiesDictionary() -> [String: Any] {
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

    private func handleMessage(_ message: WKScriptMessage) {
        guard let host, host.isMarkdownNavigationMode else { return }
        guard let body = message.body as? [String: Any] else { return }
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

    private func handleBridgeEnvelope(_ rawMsg: [String: Any], invokeID: String) {
        guard let host else { return }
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
                host.updateEditingState(payload["editing"] as? Bool ?? false)
            } else if type == "previewCloseRequested" {
                host.hide(force: false)
            }
            if !invokeID.isEmpty { resolveShellInvoke(id: invokeID, ok: true, result: nil) }
            return
        }

        guard kind == "request" else { return }
        let responsePayload: [String: Any]
        do {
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

    private func handleHostCommand(_ command: String, args: [String: Any], invokeID: String) {
        guard let host else { return }
        switch command {
        case "bootstrap_shell":
            let boot: [String: Any] = [
                "shellState": currentShellStateDictionary(),
                "hostCapabilities": currentCapabilitiesDictionary(),
            ]
            resolveShellInvoke(id: invokeID, ok: true, result: boot)

        case "set_editing_state":
            host.updateEditingState(args["editing"] as? Bool ?? false)
            resolveShellInvoke(id: invokeID, ok: true, result: nil)

        case "adjust_width_tier":
            guard !host.isEditing else {
                resolveShellInvoke(id: invokeID, ok: true, result: nil)
                return
            }
            let delta = (args["delta"] as? NSNumber)?.intValue ?? 0
            host.adjustWidthTier(by: delta, syncWeb: false)
            resolveShellInvoke(id: invokeID, ok: true, result: currentShellStateDictionary())

        case "toggle_background_mode":
            guard !host.isEditing else {
                resolveShellInvoke(id: invokeID, ok: true, result: nil)
                return
            }
            host.toggleBackgroundMode(syncWeb: false)
            resolveShellInvoke(id: invokeID, ok: true, result: currentShellStateDictionary())

        case "set_pinned":
            host.setPinnedManually(args["pinned"] as? Bool ?? false)
            resolveShellInvoke(id: invokeID, ok: true, result: currentShellStateDictionary())

        case "request_preview_close":
            resolveShellInvoke(id: invokeID, ok: true, result: nil)
            host.hide(force: false)

        case "start_preview_window_drag":
            if let event = NSApp.currentEvent {
                host.panel.performDrag(with: event)
            }
            resolveShellInvoke(id: invokeID, ok: true, result: nil)

        case "apply_diagram_patch":
            guard let docId = args["documentId"] as? String,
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

        default:
            resolveShellInvoke(id: invokeID, ok: false, result: nil, errorMessage: "Unknown host command: \(command)")
        }
    }

    private func resolveShellInvoke(id: String, ok: Bool, result: Any?, errorMessage: String? = nil) {
        guard let host else { return }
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
