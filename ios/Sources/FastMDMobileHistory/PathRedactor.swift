import Foundation

/// Sanitizes filesystem paths and diagnostic strings so personal home directories and private IPv4 literals never leak.
public enum PathRedactor {
    private static let unixUsersPrefix = "/" + "Users/"
    private static let unixHomePrefix = "/" + "home/"
    private static let windowsUsersMarker = ":/" + "Users/"

    /// Produces a relative redacted display path (`~/<basename>` or relative subpath) without leading `/`, `\`, or drive letters.
    public static func redact(_ rawPath: String) -> String {
        let trimmed = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "untitled" }

        let unwrapped = unwrapFileURLString(trimmed)
        let normalized = unwrapped.replacingOccurrences(of: "\\", with: "/")
        let filename = basename(of: normalized)

        if containsUserHomePrefix(normalized) {
            return "~/\(filename)"
        }

        if isAbsoluteOrDrivePath(normalized) {
            return "~/\(filename)"
        }

        let cleanRelative = normalized
            .split(separator: "/", omittingEmptySubsequences: true)
            .filter { $0 != "." && $0 != ".." }
            .joined(separator: "/")

        return cleanRelative.isEmpty ? filename : redactMessage(cleanRelative)
    }

    /// Scrubs embedded home-directory paths and private IPv4 literals from arbitrary diagnostic messages.
    public static func redactMessage(_ message: String) -> String {
        var output = redactHomeMatches(in: message)
        output = redactPrivateIPv4(in: output)
        return output
    }

    private static func unwrapFileURLString(_ path: String) -> String {
        guard path.lowercased().hasPrefix("file://"),
              let url = URL(string: path),
              url.isFileURL else {
            return path
        }
        return url.path
    }

    private static func basename(of normalizedPath: String) -> String {
        let trimmed = normalizedPath.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty else { return "untitled" }
        let last = trimmed.split(separator: "/", omittingEmptySubsequences: true).last.map(String.init) ?? trimmed
        let clean = last.trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty ? "untitled" : clean
    }

    private static func containsUserHomePrefix(_ normalizedPath: String) -> Bool {
        let lower = normalizedPath.lowercased()
        if lower.hasPrefix(unixUsersPrefix.lowercased()) || lower.hasPrefix(unixHomePrefix.lowercased()) {
            return true
        }
        if lower.count >= 3 {
            let chars = Array(lower.unicodeScalars)
            if (0x61...0x7A).contains(chars[0].value),
               chars[1] == ":",
               String(lower.dropFirst(1)).hasPrefix(windowsUsersMarker.lowercased()) {
                return true
            }
        }
        return false
    }

    private static func isAbsoluteOrDrivePath(_ normalizedPath: String) -> Bool {
        if normalizedPath.hasPrefix("/") {
            return true
        }
        let scalars = Array(normalizedPath.unicodeScalars)
        if scalars.count >= 2,
           ((0x41...0x5A).contains(scalars[0].value) || (0x61...0x7A).contains(scalars[0].value)),
           scalars[1] == ":" {
            return true
        }
        return false
    }

    private static func redactHomeMatches(in text: String) -> String {
        let patterns = [
            "(?i)" + NSRegularExpression.escapedPattern(for: unixUsersPrefix) + "[^/\\s:;\"')\\]]+(?:/[^\\s:;\"')\\]]*)?",
            "(?i)" + NSRegularExpression.escapedPattern(for: unixHomePrefix) + "[^/\\s:;\"')\\]]+(?:/[^\\s:;\"')\\]]*)?",
            "(?i)\\b[A-Z]:(?:\\\\\\\\|\\\\|/)" + "Users" + "(?:\\\\\\\\|\\\\|/)[^\\\\/\\s:;\"')\\]]+(?:(?:\\\\\\\\|\\\\|/)[^\\s:;\"')\\]]*)?"
        ]
        var current = text
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern) else { continue }
            let ns = current as NSString
            let matches = regex.matches(in: current, range: NSRange(location: 0, length: ns.length))
            for match in matches.reversed() {
                let raw = ns.substring(with: match.range)
                let replacement = redact(raw)
                current = (current as NSString).replacingCharacters(in: match.range, with: replacement)
            }
        }
        return current
    }

    private static func redactPrivateIPv4(in text: String) -> String {
        guard let regex = try? NSRegularExpression(pattern: "(?<![\\d.])(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})(?![\\d.])") else {
            return text
        }
        var current = text
        let matches = regex.matches(in: current, range: NSRange(location: 0, length: (current as NSString).length))
        for match in matches.reversed() {
            let ns = current as NSString
            guard let a = Int(ns.substring(with: match.range(at: 1))),
                  let b = Int(ns.substring(with: match.range(at: 2))),
                  let c = Int(ns.substring(with: match.range(at: 3))),
                  let d = Int(ns.substring(with: match.range(at: 4))),
                  (0...255).contains(a), (0...255).contains(b), (0...255).contains(c), (0...255).contains(d) else {
                continue
            }
            let isPrivate = a == 10 || (a == 172 && (16...31).contains(b)) || (a == 192 && b == 168)
            if isPrivate {
                current = ns.replacingCharacters(in: match.range, with: "[redacted-ip]")
            }
        }
        return current
    }
}
