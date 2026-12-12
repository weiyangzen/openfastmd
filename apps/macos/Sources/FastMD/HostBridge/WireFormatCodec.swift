import Foundation

enum WireKind: String, CaseIterable, Sendable {
    case sourcePatch, fingerprint, documentEdit, saveRequest, saveResult, documentOpened, appDataRequest, recentLedger, bridgeMessage
}

struct WireValidationResult: Equatable, Sendable { let ok: Bool; let errors: [String] }
struct WireFingerprint: Codable, Equatable, Sendable { let mtimeMs: Double; let byteSize: Int }
struct WireDocumentEdit: Codable, Equatable, Sendable { let startLine: Int; let endLine: Int; let lines: [String] }
struct WireSaveRequest: Codable, Equatable, Sendable { let documentId: String; let expectedFingerprint: WireFingerprint; let edit: WireDocumentEdit }
enum WireSaveStatus: String, Codable, Equatable, Sendable { case saved, conflict, rejected }
struct WireSaveResult: Codable, Equatable, Sendable { let documentId: String; let status: WireSaveStatus; let fingerprint: WireFingerprint?; let message: String? }
enum WireOpenVia: String, Codable, Equatable, Sendable { case space, openWith = "open-with", picker, share, explicitPath = "explicit-path" }
struct WireDocumentOpened: Codable, Equatable, Sendable { let documentId, displayName, redactedPath, openedAt: String; let via: WireOpenVia }
enum WireAppDataOp: String, Codable, Equatable, Sendable { case get, put, delete, clear }
struct WireAppDataRequest: Codable, Equatable, Sendable { let op: WireAppDataOp; let key: String?; let value: String? }
struct WireRecentLedgerEntry: Codable, Equatable, Sendable { let entryId, displayName, redactedPath, lastOpenedAt: String; let missing: Bool }
struct WireRecentLedger: Codable, Equatable, Sendable { let entries: [WireRecentLedgerEntry] }
enum WireBridgeMessageKind: String, Codable, Equatable, Sendable { case request, response, event }

enum WireFormatCodec {
    private static let saveStatuses: Set<String> = ["saved", "conflict", "rejected"]
    private static let openVias: Set<String> = ["space", "open-with", "picker", "share", "explicit-path"]
    private static let appDataOps: Set<String> = ["get", "put", "delete", "clear"]
    private static let bridgeKinds: Set<String> = ["request", "response", "event"]
    private static let appDataKeyRegex = try! NSRegularExpression(pattern: "^[a-z0-9][a-z0-9._-]{0,63}$")
    private static let isoUtcRegex = try! NSRegularExpression(pattern: "^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.\\d{1,9})?Z$")

    static func validate(kind: WireKind, value: Any) -> WireValidationResult { validate(kind: kind.rawValue, value: value) }

    static func validate(kind: String, value: Any) -> WireValidationResult {
        guard let wireKind = WireKind(rawValue: kind) else {
            return WireValidationResult(ok: false, errors: ["unknown wire kind: \(kind)"])
        }
        var errors: [String] = []
        switch wireKind {
        case .sourcePatch: validateSourcePatch(value, path: kind, errors: &errors)
        case .fingerprint: validateFingerprint(value, path: kind, errors: &errors)
        case .documentEdit: validateDocumentEdit(value, path: kind, errors: &errors)
        case .saveRequest: validateSaveRequest(value, path: kind, errors: &errors)
        case .saveResult: validateSaveResult(value, path: kind, errors: &errors)
        case .documentOpened: validateDocumentOpened(value, path: kind, errors: &errors)
        case .appDataRequest: validateAppDataRequest(value, path: kind, errors: &errors)
        case .recentLedger: validateRecentLedger(value, path: kind, errors: &errors)
        case .bridgeMessage: validateBridgeMessage(value, path: kind, errors: &errors)
        }
        return WireValidationResult(ok: errors.isEmpty, errors: errors)
    }

    static func validateBridgePayload(kind: String, type: String, payload: Any) -> WireValidationResult {
        guard let dict = payload as? [String: Any] else {
            return WireValidationResult(ok: false, errors: ["\(kind):\(type).payload: expected object"])
        }
        var errors: [String] = []
        switch kind {
        case "request":
            switch type {
            case "loadDocument":
                if let obj = expectObject(dict, allowed: ["documentId"], path: "loadDocument.request", errors: &errors) {
                    checkNonEmptyString(obj, "documentId", path: "loadDocument.request", errors: &errors)
                }
            case "saveDocument": validateSaveRequest(dict, path: "saveRequest", errors: &errors)
            case "appData": validateAppDataRequest(dict, path: "appDataRequest", errors: &errors)
            case "recentLedger": _ = expectObject(dict, allowed: [], path: "recentLedger.request", errors: &errors)
            default: break
            }
        case "response":
            if isBridgeErrorEnvelope(dict) { return WireValidationResult(ok: true, errors: []) }
            switch type {
            case "loadDocument":
                if let obj = expectObject(dict, allowed: ["text", "fingerprint", "documentId"], path: "loadDocument.response", errors: &errors) {
                    if !(obj["text"] is String) { errors.append("loadDocument.response.text: expected string") }
                    if let fp = obj["fingerprint"] { validateFingerprint(fp, path: "loadDocument.response.fingerprint", errors: &errors) }
                    else { errors.append("loadDocument.response.fingerprint: required") }
                    if let docId = obj["documentId"], !((docId as? String).map { !$0.isEmpty } ?? false) {
                        errors.append("loadDocument.response.documentId: expected non-empty string")
                    }
                }
            case "saveDocument": validateSaveResult(dict, path: "saveResult", errors: &errors)
            case "appData":
                if let obj = expectObject(dict, allowed: ["value", "keys"], path: "appData.response", errors: &errors) {
                    if let val = obj["value"], !(val is String) { errors.append("appData.response.value: expected string") }
                    if let keys = obj["keys"], ((keys as? [Any])?.allSatisfy { $0 is String }) != true {
                        errors.append("appData.response.keys: expected string[]")
                    }
                }
            case "recentLedger": validateRecentLedger(dict, path: "recentLedger", errors: &errors)
            default: break
            }
        case "event":
            if type == "documentOpened" { validateDocumentOpened(dict, path: "documentOpened", errors: &errors) }
            else if type == "sourcePatch" { validateSourcePatch(dict, path: "sourcePatch", errors: &errors) }
        default: errors.append("unknown bridge message kind: \(kind)")
        }
        return WireValidationResult(ok: errors.isEmpty, errors: errors)
    }

    private static func isBridgeErrorEnvelope(_ dict: [String: Any]) -> Bool {
        guard dict.count == 1, let inner = dict["__bridgeError"] as? [String: Any],
              let message = inner["message"] as? String, !message.isEmpty else { return false }
        if let code = inner["code"], !(code is String) { return false }
        return inner.keys.allSatisfy { $0 == "code" || $0 == "message" }
    }

    private static func isBool(_ value: Any) -> Bool {
        (value as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
    }

    private static func asFiniteNumber(_ value: Any) -> Double? {
        guard let num = value as? NSNumber, !isBool(num) else { return nil }
        return num.doubleValue.isFinite ? num.doubleValue : nil
    }

    private static func asInt(_ value: Any) -> Int? { asFiniteNumber(value).flatMap { Int(exactly: $0) } }

    private static func expectObject(_ value: Any, allowed: Set<String>, path: String, errors: inout [String]) -> [String: Any]? {
        guard let dict = value as? [String: Any] else { errors.append("\(path): expected object"); return nil }
        for key in dict.keys where !allowed.contains(key) { errors.append("\(path): unknown key \(key)") }
        return dict
    }

    private static func checkNonEmptyString(_ dict: [String: Any], _ key: String, path: String, errors: inout [String]) {
        guard let s = dict[key] as? String, !s.isEmpty else { errors.append("\(path).\(key): expected non-empty string"); return }
    }

    private static func checkIntMin(_ dict: [String: Any], _ key: String, min: Int, path: String, errors: inout [String]) -> Int? {
        guard let raw = dict[key], let n = asInt(raw), n >= min else { errors.append("\(path).\(key): expected integer >= \(min)"); return nil }
        return n
    }

    private static func checkNumberMin(_ dict: [String: Any], _ key: String, min: Double, path: String, errors: inout [String]) {
        guard let raw = dict[key], let n = asFiniteNumber(raw), n >= min else { errors.append("\(path).\(key): expected finite number >= \(min)"); return }
    }

    private static func checkEnum(_ dict: [String: Any], _ key: String, allowed: Set<String>, path: String, errors: inout [String]) -> String? {
        guard let s = dict[key] as? String, allowed.contains(s) else { errors.append("\(path).\(key): invalid enum"); return nil }
        return s
    }

    private static func checkRedactedPath(_ dict: [String: Any], path: String, errors: inout [String]) {
        guard let s = dict["redactedPath"] as? String, !s.isEmpty else { errors.append("\(path).redactedPath: expected non-empty string"); return }
        let chars = Array(s.unicodeScalars)
        let hasDrive = chars.count >= 2 && chars[0].isASCII && CharacterSet.letters.contains(chars[0]) && chars[1] == ":"
        if s.hasPrefix("/") || s.hasPrefix("\\") || hasDrive { errors.append("\(path).redactedPath: must be relative") }
    }

    private static func checkIsoUtc(_ dict: [String: Any], _ key: String, path: String, errors: inout [String]) {
        guard let s = dict[key] as? String else { errors.append("\(path).\(key): expected ISO-8601 UTC string"); return }
        let ns = s as NSString
        guard let m = isoUtcRegex.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)),
              let y = Int(ns.substring(with: m.range(at: 1))), let mo = Int(ns.substring(with: m.range(at: 2))),
              let d = Int(ns.substring(with: m.range(at: 3))), let h = Int(ns.substring(with: m.range(at: 4))),
              let mi = Int(ns.substring(with: m.range(at: 5))), let sec = Int(ns.substring(with: m.range(at: 6))) else {
            errors.append("\(path).\(key): must match ISO-8601 UTC"); return
        }
        let leap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0)
        let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        if !(1...12).contains(mo) || !(1...days[mo - 1]).contains(d) || !(0...23).contains(h) || !(0...59).contains(mi) || !(0...59).contains(sec) {
            errors.append("\(path).\(key): invalid calendar timestamp")
        }
    }

    private static func validateFingerprint(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["mtimeMs", "byteSize"], path: path, errors: &errors) else { return }
        checkNumberMin(obj, "mtimeMs", min: 0, path: path, errors: &errors)
        _ = checkIntMin(obj, "byteSize", min: 0, path: path, errors: &errors)
    }

    private static func validateDocumentEdit(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["startLine", "endLine", "lines"], path: path, errors: &errors) else { return }
        let s = checkIntMin(obj, "startLine", min: 1, path: path, errors: &errors)
        let e = checkIntMin(obj, "endLine", min: 1, path: path, errors: &errors)
        if let s, let e, e < s { errors.append("\(path).endLine: must be >= startLine") }
        guard let rawLines = obj["lines"] as? [Any], rawLines.allSatisfy({ $0 is String }) else {
            errors.append("\(path).lines: expected string[]"); return
        }
    }

    private static func validateSourcePatch(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["fenceIndex", "mallard", "source"], path: path, errors: &errors) else { return }
        _ = checkIntMin(obj, "fenceIndex", min: 0, path: path, errors: &errors)
        let hasMallard = obj["mallard"] != nil && !(obj["mallard"] is NSNull)
        let hasSource = obj["source"] != nil && !(obj["source"] is NSNull)
        if !hasMallard && !hasSource { errors.append("\(path): requires mallard or source") }
        if let mallard = obj["mallard"], !(mallard is NSNull), !(mallard is [String: Any]) { errors.append("\(path).mallard: expected object") }
        if let source = obj["source"], !(source is NSNull) { validateDocumentEdit(source, path: "\(path).source", errors: &errors) }
    }

    private static func validateSaveRequest(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["documentId", "expectedFingerprint", "edit"], path: path, errors: &errors) else { return }
        checkNonEmptyString(obj, "documentId", path: path, errors: &errors)
        if let fp = obj["expectedFingerprint"] { validateFingerprint(fp, path: "\(path).expectedFingerprint", errors: &errors) }
        else { errors.append("\(path).expectedFingerprint: required") }
        if let edit = obj["edit"] { validateDocumentEdit(edit, path: "\(path).edit", errors: &errors) }
        else { errors.append("\(path).edit: required") }
    }

    private static func validateSaveResult(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["documentId", "status", "fingerprint", "message"], path: path, errors: &errors) else { return }
        checkNonEmptyString(obj, "documentId", path: path, errors: &errors)
        let status = checkEnum(obj, "status", allowed: saveStatuses, path: path, errors: &errors)
        if let fp = obj["fingerprint"], !(fp is NSNull) { validateFingerprint(fp, path: "\(path).fingerprint", errors: &errors) }
        else if status == "saved" { errors.append("\(path).fingerprint: required when saved") }
        if let msg = obj["message"], !(msg is NSNull), !(msg is String) { errors.append("\(path).message: expected string") }
    }

    private static func validateDocumentOpened(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["documentId", "displayName", "redactedPath", "openedAt", "via"], path: path, errors: &errors) else { return }
        checkNonEmptyString(obj, "documentId", path: path, errors: &errors)
        checkNonEmptyString(obj, "displayName", path: path, errors: &errors)
        checkRedactedPath(obj, path: path, errors: &errors)
        checkIsoUtc(obj, "openedAt", path: path, errors: &errors)
        _ = checkEnum(obj, "via", allowed: openVias, path: path, errors: &errors)
    }

    private static func validateAppDataRequest(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["op", "key", "value"], path: path, errors: &errors) else { return }
        let op = checkEnum(obj, "op", allowed: appDataOps, path: path, errors: &errors)
        if let key = obj["key"], !(key is NSNull) {
            guard let s = key as? String, appDataKeyRegex.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil else {
                errors.append("\(path).key: invalid key format"); return
            }
        } else if op != "clear" { errors.append("\(path).key: required") }
        if let val = obj["value"], !(val is NSNull) {
            if !(val is String) { errors.append("\(path).value: expected string") }
        } else if op == "put" { errors.append("\(path).value: required for put") }
    }

    private static func validateRecentLedger(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["entries"], path: path, errors: &errors) else { return }
        guard let entries = obj["entries"] as? [Any] else { errors.append("\(path).entries: expected array"); return }
        for (idx, item) in entries.enumerated() {
            let ePath = "\(path).entries[\(idx)]"
            guard let entry = expectObject(item, allowed: ["entryId", "displayName", "redactedPath", "lastOpenedAt", "missing"], path: ePath, errors: &errors) else { continue }
            checkNonEmptyString(entry, "entryId", path: ePath, errors: &errors)
            checkNonEmptyString(entry, "displayName", path: ePath, errors: &errors)
            checkRedactedPath(entry, path: ePath, errors: &errors)
            checkIsoUtc(entry, "lastOpenedAt", path: ePath, errors: &errors)
            if let missing = entry["missing"] { if !isBool(missing) { errors.append("\(ePath).missing: expected boolean") } }
            else { errors.append("\(ePath).missing: required") }
        }
    }

    private static func validateBridgeMessage(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["v", "id", "kind", "type", "payload"], path: path, errors: &errors) else { return }
        if asInt(obj["v"] ?? NSNull()) != 1 { errors.append("\(path).v: expected integer 1") }
        checkNonEmptyString(obj, "id", path: path, errors: &errors)
        _ = checkEnum(obj, "kind", allowed: bridgeKinds, path: path, errors: &errors)
        checkNonEmptyString(obj, "type", path: path, errors: &errors)
        if !(obj["payload"] is [String: Any]) { errors.append("\(path).payload: expected object") }
    }
}
