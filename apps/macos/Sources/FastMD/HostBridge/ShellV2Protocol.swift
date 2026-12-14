import Foundation

enum ShellErrorCode: String, Error, Sendable, Equatable {
    case invalid = "INVALID"
    case stale = "STALE"
    case busy = "BUSY"
    case outsideRoot = "OUTSIDE_ROOT"
    case grantRequired = "GRANT_REQUIRED"
    case unsupported = "UNSUPPORTED"
    case notFound = "NOT_FOUND"
    case tooLarge = "TOO_LARGE"
    case decode = "DECODE"
    case conflict = "CONFLICT"
    case cancelled = "CANCELLED"
    case io = "IO"
}

enum ShellLaunchKind: String, Sendable, Equatable {
    case manager
    case explicit
    case recent
    case nested
}

enum ShellCloseReason: String, Sendable, Equatable, CaseIterable {
    case escape
    case space
    case focusLost = "focus-lost"
    case outsideClick = "outside-click"
    case appSwitch = "app-switch"

    var isExplicitUserClose: Bool {
        self == .escape
    }

    var isPassiveDismissal: Bool {
        switch self {
        case .focusLost, .outsideClick, .appSwitch:
            return true
        case .escape, .space:
            return false
        }
    }
}

struct ShellCapabilitiesV2: Sendable, Equatable {
    var canPin: Bool
    var canOpenNested: Bool
    var canResize: Bool
    var canSaveCopy: Bool

    func toDictionary() -> [String: Any] {
        [
            "canPin": canPin,
            "canOpenNested": canOpenNested,
            "canResize": canResize,
            "canSaveCopy": canSaveCopy,
        ]
    }
}

struct ShellRequestEnvelope: Sendable, Equatable {
    let id: String
    let sessionId: String
    let revision: UInt64
}

enum ParsedShellCommand: Sendable, Equatable {
    case readerReady(ShellRequestEnvelope, seq: UInt64)
    case setEditingState(ShellRequestEnvelope, editing: Bool, dirty: Bool, saving: Bool)
    case requestPreviewClose(ShellRequestEnvelope, reason: ShellCloseReason)
    case setPinned(ShellRequestEnvelope, pinned: Bool)
    case openNestedMarkdown(ShellRequestEnvelope, documentId: String, rawHref: String)
    case adjustWidthTier(ShellRequestEnvelope, delta: Int)
    case toggleBackgroundMode(ShellRequestEnvelope)
    case saveCopy(
        ShellRequestEnvelope,
        ticket: String,
        suggestedName: String,
        mediaType: String,
        offset: Int,
        bytes: Data,
        final: Bool
    )

    var envelope: ShellRequestEnvelope {
        switch self {
        case .readerReady(let env, _),
             .setEditingState(let env, _, _, _),
             .requestPreviewClose(let env, _),
             .setPinned(let env, _),
             .openNestedMarkdown(let env, _, _),
             .adjustWidthTier(let env, _),
             .toggleBackgroundMode(let env),
             .saveCopy(let env, _, _, _, _, _, _):
            return env
        }
    }
}

enum ShellV2Codec {
    static let shellVersion = 2
    static let maxChunkBytes = 262_144
    static let maxCopyBytes = 33_554_432
    static let fallbackRequestID = "00000000-0000-0000-0000-000000000000"

    private static let uuidRegex = try! NSRegularExpression(
        pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    )
    private static let mediaTypeRegex = try! NSRegularExpression(
        pattern: "^[A-Za-z0-9_+-]+/[A-Za-z0-9_.+-]+$"
    )
    private static let suggestedNameRegex = try! NSRegularExpression(
        pattern: "^[^/\\\\:\\u0000-\\u001F]{1,255}$"
    )

    static func isValidUUID(_ value: String) -> Bool {
        let ns = value as NSString
        return uuidRegex.firstMatch(in: value, range: NSRange(location: 0, length: ns.length)) != nil
    }

    static func okReply(id: String, value: [String: Any]) -> [String: Any] {
        [
            "id": id,
            "ok": true,
            "value": value,
        ]
    }

    static func errorReply(
        id: String,
        code: ShellErrorCode,
        retryable: Bool = false
    ) -> [String: Any] {
        [
            "id": isValidUUID(id) ? id : fallbackRequestID,
            "ok": false,
            "code": code.rawValue,
            "retryable": retryable,
        ]
    }

    static func extractRequestID(from raw: [String: Any]) -> String {
        if let id = raw["id"] as? String, isValidUUID(id) {
            return id
        }
        return fallbackRequestID
    }

    static func parse(command: String, raw: [String: Any]) -> Result<ParsedShellCommand, ShellErrorCode> {
        guard strictInt(raw["v"]) == shellVersion,
              let id = raw["id"] as? String, isValidUUID(id),
              let sessionId = raw["sessionId"] as? String, isValidUUID(sessionId),
              let revision = strictCount(raw["revision"])
        else {
            return .failure(.invalid)
        }
        let env = ShellRequestEnvelope(id: id, sessionId: sessionId, revision: revision)

        switch command {
        case "reader_ready":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "seq"]),
                  let seq = strictCount(raw["seq"])
            else { return .failure(.invalid) }
            return .success(.readerReady(env, seq: seq))

        case "set_editing_state":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "editing", "dirty", "saving"]),
                  let editing = strictBool(raw["editing"]),
                  let dirty = strictBool(raw["dirty"]),
                  let saving = strictBool(raw["saving"])
            else { return .failure(.invalid) }
            return .success(.setEditingState(env, editing: editing, dirty: dirty, saving: saving))

        case "request_preview_close":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "reason"]),
                  let reasonRaw = raw["reason"] as? String,
                  let reason = ShellCloseReason(rawValue: reasonRaw)
            else { return .failure(.invalid) }
            return .success(.requestPreviewClose(env, reason: reason))

        case "set_pinned":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "pinned"]),
                  let pinned = strictBool(raw["pinned"])
            else { return .failure(.invalid) }
            return .success(.setPinned(env, pinned: pinned))

        case "open_nested_markdown":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "documentId", "rawHref"]),
                  let docId = raw["documentId"] as? String,
                  !docId.isEmpty,
                  docId.utf8.count <= 4096,
                  let rawHref = raw["rawHref"] as? String
            else { return .failure(.invalid) }
            return .success(.openNestedMarkdown(env, documentId: docId, rawHref: rawHref))

        case "adjust_width_tier":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision", "delta"]),
                  let delta = strictInt(raw["delta"]),
                  delta == -1 || delta == 1
            else { return .failure(.invalid) }
            return .success(.adjustWidthTier(env, delta: delta))

        case "toggle_background_mode":
            guard exactKeys(raw, ["v", "id", "sessionId", "revision"]) else {
                return .failure(.invalid)
            }
            return .success(.toggleBackgroundMode(env))

        case "save_copy":
            return parseSaveCopy(env: env, raw: raw)

        default:
            return .failure(.invalid)
        }
    }

    private static func parseSaveCopy(
        env: ShellRequestEnvelope,
        raw: [String: Any]
    ) -> Result<ParsedShellCommand, ShellErrorCode> {
        let requiredKeys: Set<String> = [
            "v", "id", "sessionId", "revision",
            "ticket", "suggestedName", "mediaType", "offset", "bytes", "final",
        ]
        guard exactKeys(raw, requiredKeys),
              let ticket = raw["ticket"] as? String, isValidUUID(ticket),
              let suggestedName = raw["suggestedName"] as? String,
              matches(suggestedNameRegex, suggestedName),
              suggestedName != ".", suggestedName != "..",
              let mediaType = raw["mediaType"] as? String,
              matches(mediaTypeRegex, mediaType),
              let finalFlag = strictBool(raw["final"]),
              let offsetU64 = strictCount(raw["offset"]),
              offsetU64 <= UInt64(maxCopyBytes),
              let rawBytes = raw["bytes"] as? [Any],
              rawBytes.count <= maxChunkBytes
        else {
            return .failure(.invalid)
        }
        let offset = Int(offsetU64)
        if offset + rawBytes.count > maxCopyBytes {
            return .failure(.tooLarge)
        }
        var data = Data()
        data.reserveCapacity(rawBytes.count)
        for elem in rawBytes {
            guard let byteVal = strictInt(elem), (0...255).contains(byteVal) else {
                return .failure(.invalid)
            }
            data.append(UInt8(byteVal))
        }
        return .success(.saveCopy(
            env,
            ticket: ticket,
            suggestedName: suggestedName,
            mediaType: mediaType,
            offset: offset,
            bytes: data,
            final: finalFlag
        ))
    }

    static func requestFingerprint(command: String, raw: [String: Any]) -> String {
        guard JSONSerialization.isValidJSONObject(raw),
              let data = try? JSONSerialization.data(withJSONObject: raw, options: [.sortedKeys]),
              let encoded = String(data: data, encoding: .utf8)
        else {
            return "\(command):invalid"
        }
        return "\(command):\(encoded)"
    }

    private static func exactKeys(_ dict: [String: Any], _ expected: Set<String>) -> Bool {
        dict.count == expected.count && Set(dict.keys) == expected
    }

    private static func strictBool(_ value: Any?) -> Bool? {
        guard let num = value as? NSNumber, CFGetTypeID(num) == CFBooleanGetTypeID() else {
            return nil
        }
        return num.boolValue
    }

    private static func strictInt(_ value: Any?) -> Int? {
        guard let num = value as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() else {
            return nil
        }
        let d = num.doubleValue
        guard d.isFinite, d.rounded(.towardZero) == d,
              d >= Double(Int.min), d <= Double(Int.max)
        else { return nil }
        return Int(d)
    }

    private static func strictCount(_ value: Any?) -> UInt64? {
        guard let num = value as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() else {
            return nil
        }
        let d = num.doubleValue
        // JS safe integer ceiling: 2^53 - 1
        guard d.isFinite, d >= 0, d <= 9_007_199_254_740_991.0, d.rounded(.towardZero) == d else {
            return nil
        }
        return UInt64(d)
    }

    private static func matches(_ regex: NSRegularExpression, _ s: String) -> Bool {
        let ns = s as NSString
        return regex.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) != nil
    }
}

final class ShellRequestCache {
    private static let capacity = 64
    private struct Entry {
        let id: String
        let fingerprint: String
        let reply: [String: Any]
    }

    private var entries: [Entry] = []

    enum LookupResult {
        case miss
        case hit([String: Any])
        case argumentMismatch
    }

    func lookup(id: String, fingerprint: String) -> LookupResult {
        guard let entry = entries.first(where: { $0.id == id }) else {
            return .miss
        }
        if entry.fingerprint == fingerprint {
            return .hit(entry.reply)
        }
        return .argumentMismatch
    }

    func store(id: String, fingerprint: String, reply: [String: Any]) {
        entries.removeAll { $0.id == id }
        entries.append(Entry(id: id, fingerprint: fingerprint, reply: reply))
        if entries.count > Self.capacity {
            entries.removeFirst(entries.count - Self.capacity)
        }
    }

    func clear() {
        entries.removeAll()
    }
}
