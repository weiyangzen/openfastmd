import Foundation

public enum WireKind: String, CaseIterable, Codable, Equatable, Sendable {
    case sourcePatch, fingerprint, documentEdit, saveRequest, saveResult
    case documentOpened, appDataRequest, recentLedger, bridgeMessage
}

public struct WireValidationResult: Equatable, Sendable {
    public let ok: Bool
    public let errors: [String]
    public init(ok: Bool, errors: [String]) {
        self.ok = ok
        self.errors = errors
    }
}

public enum WireCodecError: Error, Equatable, Sendable {
    case invalidJSON
    case validationFailed([String])
}

public struct WireFingerprint: Codable, Equatable, Sendable {
    public let mtimeMs: Double
    public let byteSize: Int
    public init(mtimeMs: Double, byteSize: Int) { self.mtimeMs = mtimeMs; self.byteSize = byteSize }
}

public struct WireDocumentEdit: Codable, Equatable, Sendable {
    public let startLine: Int
    public let endLine: Int
    public let lines: [String]
    public init(startLine: Int, endLine: Int, lines: [String]) { self.startLine = startLine; self.endLine = endLine; self.lines = lines }
}

public struct WireSaveRequest: Codable, Equatable, Sendable {
    public let documentId: String
    public let expectedFingerprint: WireFingerprint
    public let edit: WireDocumentEdit
    public init(documentId: String, expectedFingerprint: WireFingerprint, edit: WireDocumentEdit) {
        self.documentId = documentId; self.expectedFingerprint = expectedFingerprint; self.edit = edit
    }
}

public enum WireSaveStatus: String, CaseIterable, Codable, Equatable, Sendable { case saved, conflict, rejected }

public struct WireSaveResult: Codable, Equatable, Sendable {
    public let documentId: String
    public let status: WireSaveStatus
    public let fingerprint: WireFingerprint?
    public let message: String?
    public init(documentId: String, status: WireSaveStatus, fingerprint: WireFingerprint? = nil, message: String? = nil) {
        self.documentId = documentId; self.status = status; self.fingerprint = fingerprint; self.message = message
    }
}

public enum WireOpenVia: String, CaseIterable, Codable, Equatable, Sendable {
    case space
    case openWith = "open-with"
    case picker, share
    case explicitPath = "explicit-path"
}

public struct WireDocumentOpened: Codable, Equatable, Sendable {
    public let documentId: String
    public let displayName: String
    public let redactedPath: String
    public let openedAt: String
    public let via: WireOpenVia
    public init(documentId: String, displayName: String, redactedPath: String, openedAt: String, via: WireOpenVia) {
        self.documentId = documentId; self.displayName = displayName; self.redactedPath = redactedPath; self.openedAt = openedAt; self.via = via
    }
}

public enum WireAppDataOp: String, CaseIterable, Codable, Equatable, Sendable { case get, put, delete, clear }

public struct WireAppDataRequest: Codable, Equatable, Sendable {
    public let op: WireAppDataOp
    public let key: String?
    public let value: String?
    public init(op: WireAppDataOp, key: String? = nil, value: String? = nil) { self.op = op; self.key = key; self.value = value }
}

public struct WireRecentLedgerEntry: Codable, Equatable, Sendable {
    public let entryId: String
    public let displayName: String
    public let redactedPath: String
    public let lastOpenedAt: String
    public let missing: Bool
    public init(entryId: String, displayName: String, redactedPath: String, lastOpenedAt: String, missing: Bool) {
        self.entryId = entryId; self.displayName = displayName; self.redactedPath = redactedPath; self.lastOpenedAt = lastOpenedAt; self.missing = missing
    }
}

public struct WireRecentLedger: Codable, Equatable, Sendable {
    public let entries: [WireRecentLedgerEntry]
    public init(entries: [WireRecentLedgerEntry]) { self.entries = entries }
}

public enum WireBridgeMessageKind: String, CaseIterable, Codable, Equatable, Sendable { case request, response, event }

public enum WireFormatCodec {
    private static let saveStatuses: Set<String> = ["saved", "conflict", "rejected"]
    private static let openVias: Set<String> = ["space", "open-with", "picker", "share", "explicit-path"]
    private static let appDataOps: Set<String> = ["get", "put", "delete", "clear"]
    private static let bridgeKinds: Set<String> = ["request", "response", "event"]
    private static let appDataKeyRegex = try! NSRegularExpression(pattern: "^[a-z0-9][a-z0-9._-]{0,63}$")
    private static let isoUtcRegex = try! NSRegularExpression(pattern: "^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.\\d{1,9})?Z$")

    public static func validate(kind: WireKind, value: Any) -> WireValidationResult {
        validate(kind: kind.rawValue, value: value)
    }

    public static func validate(kind: String, value: Any) -> WireValidationResult {
        guard let k = WireKind(rawValue: kind) else {
            return WireValidationResult(ok: false, errors: ["unknown wire kind: \(kind)"])
        }
        var errors: [String] = []
        switch k {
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

    public static func validateJSON(_ data: Data, kind: WireKind) -> WireValidationResult {
        guard let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
            return WireValidationResult(ok: false, errors: ["invalid JSON"])
        }
        return validate(kind: kind, value: obj)
    }

    public static func decode<T: Decodable>(_ type: T.Type, kind: WireKind, from data: Data) throws -> T {
        guard let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else {
            throw WireCodecError.invalidJSON
        }
        let check = validate(kind: kind, value: obj)
        guard check.ok else { throw WireCodecError.validationFailed(check.errors) }
        return try JSONDecoder().decode(type, from: data)
    }

    public static func encode<T: Encodable>(_ value: T, kind: WireKind) throws -> Data {
        let data = try JSONEncoder().encode(value)
        let check = validateJSON(data, kind: kind)
        guard check.ok else { throw WireCodecError.validationFailed(check.errors) }
        return data
    }

    private static func isBool(_ value: Any) -> Bool {
        guard let num = value as? NSNumber else { return false }
        return CFGetTypeID(num) == CFBooleanGetTypeID()
    }

    private static func asFiniteNumber(_ value: Any) -> Double? {
        guard let num = value as? NSNumber, !isBool(num) else { return nil }
        let d = num.doubleValue
        return d.isFinite ? d : nil
    }

    private static func asInt(_ value: Any) -> Int? {
        guard let d = asFiniteNumber(value) else { return nil }
        return Int(exactly: d)
    }

    private static func expectObject(_ value: Any, allowed: Set<String>, path: String, errors: inout [String]) -> [String: Any]? {
        guard let dict = value as? [String: Any] else {
            errors.append("\(path): expected object")
            return nil
        }
        for key in dict.keys where !allowed.contains(key) {
            errors.append("\(path): unknown key \(key)")
        }
        return dict
    }

    private static func checkNonEmptyString(_ dict: [String: Any], _ key: String, path: String, errors: inout [String]) {
        guard let s = dict[key] as? String, !s.isEmpty else {
            errors.append("\(path).\(key): expected non-empty string")
            return
        }
    }

    private static func checkIntMin(_ dict: [String: Any], _ key: String, min: Int, path: String, errors: inout [String]) -> Int? {
        guard let raw = dict[key], let n = asInt(raw), n >= min else {
            errors.append("\(path).\(key): expected integer >= \(min)")
            return nil
        }
        return n
    }

    private static func checkNumberMin(_ dict: [String: Any], _ key: String, min: Double, path: String, errors: inout [String]) {
        guard let raw = dict[key], let n = asFiniteNumber(raw), n >= min else {
            errors.append("\(path).\(key): expected finite number >= \(min)")
            return
        }
    }

    private static func checkEnum(_ dict: [String: Any], _ key: String, allowed: Set<String>, path: String, errors: inout [String]) -> String? {
        guard let s = dict[key] as? String, allowed.contains(s) else {
            errors.append("\(path).\(key): invalid enum")
            return nil
        }
        return s
    }

    private static func checkRedactedPath(_ dict: [String: Any], path: String, errors: inout [String]) {
        guard let s = dict["redactedPath"] as? String, !s.isEmpty else {
            errors.append("\(path).redactedPath: expected non-empty string")
            return
        }
        let chars = Array(s.unicodeScalars)
        let hasDrivePrefix = chars.count >= 2 && CharacterSet.letters.contains(chars[0]) && chars[0].isASCII && chars[1] == ":"
        if s.hasPrefix("/") || s.hasPrefix("\\") || hasDrivePrefix {
            errors.append("\(path).redactedPath: must be relative")
        }
    }

    private static func checkIsoUtc(_ dict: [String: Any], _ key: String, path: String, errors: inout [String]) {
        guard let s = dict[key] as? String else {
            errors.append("\(path).\(key): expected ISO-8601 UTC string")
            return
        }
        let ns = s as NSString
        guard let match = isoUtcRegex.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)),
              let year = Int(ns.substring(with: match.range(at: 1))),
              let month = Int(ns.substring(with: match.range(at: 2))),
              let day = Int(ns.substring(with: match.range(at: 3))),
              let hour = Int(ns.substring(with: match.range(at: 4))),
              let minute = Int(ns.substring(with: match.range(at: 5))),
              let second = Int(ns.substring(with: match.range(at: 6))) else {
            errors.append("\(path).\(key): must match ISO-8601 UTC")
            return
        }
        let daysPerMonth = [31, ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        if !(1...12).contains(month) || !(1...daysPerMonth[month - 1]).contains(day) || !(0...23).contains(hour) || !(0...59).contains(minute) || !(0...59).contains(second) {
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
        let start = checkIntMin(obj, "startLine", min: 1, path: path, errors: &errors)
        let end = checkIntMin(obj, "endLine", min: 1, path: path, errors: &errors)
        if let s = start, let e = end, e < s { errors.append("\(path).endLine: must be >= startLine") }
        guard let rawLines = obj["lines"] as? [Any], rawLines.allSatisfy({ $0 is String }) else {
            errors.append("\(path).lines: expected string[]")
            return
        }
    }

    private static func validateSourcePatch(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["fenceIndex", "mallard", "source"], path: path, errors: &errors) else { return }
        _ = checkIntMin(obj, "fenceIndex", min: 0, path: path, errors: &errors)
        let hasMallard = obj["mallard"] != nil
        let hasSource = obj["source"] != nil
        if !hasMallard && !hasSource { errors.append("\(path): requires mallard or source") }
        if let mallard = obj["mallard"], !(mallard is [String: Any]) { errors.append("\(path).mallard: expected object") }
        if let source = obj["source"] { validateDocumentEdit(source, path: "\(path).source", errors: &errors) }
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
        if let fp = obj["fingerprint"] { validateFingerprint(fp, path: "\(path).fingerprint", errors: &errors) }
        else if status == "saved" { errors.append("\(path).fingerprint: required when saved") }
        if let msg = obj["message"], !(msg is String) { errors.append("\(path).message: expected string") }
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
        if let key = obj["key"] {
            guard let s = key as? String,
                  appDataKeyRegex.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) != nil else {
                errors.append("\(path).key: invalid key format")
                return
            }
        } else if op != "clear" {
            errors.append("\(path).key: required")
        }
        if let val = obj["value"] {
            if !(val is String) { errors.append("\(path).value: expected string") }
        } else if op == "put" {
            errors.append("\(path).value: required for put")
        }
    }

    private static func validateRecentLedger(_ value: Any, path: String, errors: inout [String]) {
        guard let obj = expectObject(value, allowed: ["entries"], path: path, errors: &errors) else { return }
        guard let entries = obj["entries"] as? [Any] else {
            errors.append("\(path).entries: expected array")
            return
        }
        for (idx, item) in entries.enumerated() {
            let ePath = "\(path).entries[\(idx)]"
            guard let entry = expectObject(item, allowed: ["entryId", "displayName", "redactedPath", "lastOpenedAt", "missing"], path: ePath, errors: &errors) else { continue }
            checkNonEmptyString(entry, "entryId", path: ePath, errors: &errors)
            checkNonEmptyString(entry, "displayName", path: ePath, errors: &errors)
            checkRedactedPath(entry, path: ePath, errors: &errors)
            checkIsoUtc(entry, "lastOpenedAt", path: ePath, errors: &errors)
            if let missing = entry["missing"] {
                if !isBool(missing) { errors.append("\(ePath).missing: expected boolean") }
            } else {
                errors.append("\(ePath).missing: required")
            }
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
