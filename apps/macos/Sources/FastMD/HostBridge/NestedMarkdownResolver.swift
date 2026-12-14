import Darwin
import Foundation

struct ResolvedNestedMarkdown: Equatable, Sendable {
    let fileURL: URL
    let fragment: String
}

/// Validates and resolves a relative `.md` link from a source Markdown document
/// strictly inside the session's authorized root directory.
/// Rejects path traversal above root, null bytes, encoded separators or dot segments,
/// reserved device names, non-`.md` targets, non-regular files, and any symlink in
/// the traversed subpath or leaf.
enum NestedMarkdownResolver {
    static let maxHrefUTF8Bytes = 4096
    static let maxPathComponents = 128

    private static let reservedDeviceRegex = try! NSRegularExpression(
        pattern: "^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\\.|$)",
        options: [.caseInsensitive]
    )

    static func resolve(
        rawHref: String,
        sourceDocumentURL: URL,
        authorizedRoot: URL
    ) -> Result<ResolvedNestedMarkdown, ShellErrorCode> {
        let parsed = parseRelativeMarkdownHref(rawHref)
        guard case .success(let target) = parsed else {
            if case .failure(let err) = parsed { return .failure(err) }
            return .failure(.invalid)
        }

        let canonicalRoot = authorizedRoot.standardizedFileURL.resolvingSymlinksInPath()
        let canonicalSource = sourceDocumentURL.standardizedFileURL.resolvingSymlinksInPath()
        let sourceDir = canonicalSource.deletingLastPathComponent()

        guard let baseComponents = relativeComponents(of: sourceDir, inside: canonicalRoot) else {
            return .failure(.outsideRoot)
        }

        var stack = baseComponents
        for component in target.components {
            if component == "." {
                continue
            } else if component == ".." {
                if stack.isEmpty {
                    return .failure(.outsideRoot)
                }
                stack.removeLast()
            } else {
                stack.append(component)
            }
        }

        guard !stack.isEmpty else {
            return .failure(.invalid)
        }
        guard let last = stack.last, last.lowercased().hasSuffix(".md") else {
            return .failure(.invalid)
        }

        return walkWithoutSymlinks(
            root: canonicalRoot,
            relativeComponents: stack,
            fragment: target.fragment
        )
    }

    private struct ParsedHref {
        let components: [String]
        let fragment: String
    }

    private static func parseRelativeMarkdownHref(_ raw: String) -> Result<ParsedHref, ShellErrorCode> {
        guard !raw.isEmpty,
              raw == raw.trimmingCharacters(in: .whitespacesAndNewlines),
              raw.utf8.count <= maxHrefUTF8Bytes,
              !containsUnsafeScalars(raw)
        else {
            return .failure(.invalid)
        }

        let lower = raw.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") || lower.hasPrefix("file:")
            || lower.hasPrefix("//") || raw.hasPrefix("/") || raw.hasPrefix("\\")
        {
            return .failure(.invalid)
        }

        let pathPart: String
        let fragment: String
        if let hashIndex = raw.firstIndex(of: "#") {
            pathPart = String(raw[..<hashIndex])
            let rawFrag = String(raw[raw.index(after: hashIndex)...])
            guard let decodedFrag = strictSinglePercentDecode(rawFrag) else {
                return .failure(.invalid)
            }
            let normalizedFrag = decodedFrag.precomposedStringWithCanonicalMapping
            guard !containsUnsafeScalars(normalizedFrag) else {
                return .failure(.invalid)
            }
            fragment = normalizedFrag
        } else {
            pathPart = raw
            fragment = ""
        }

        guard !pathPart.isEmpty, !pathPart.contains("?") else {
            return .failure(.invalid)
        }

        let rawSegments = pathPart.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !rawSegments.isEmpty, rawSegments.count <= maxPathComponents else {
            return .failure(.invalid)
        }

        var parts: [String] = []
        parts.reserveCapacity(rawSegments.count)
        for segment in rawSegments {
            guard !segment.isEmpty else {
                return .failure(.invalid)
            }
            guard let decoded = strictSinglePercentDecode(segment) else {
                return .failure(.invalid)
            }
            let normalized = decoded.precomposedStringWithCanonicalMapping
            if normalized == "." || normalized == ".." {
                // Reject encoded dot segments such as %2e or %2e%2e.
                guard segment == normalized else {
                    return .failure(.invalid)
                }
                parts.append(normalized)
                continue
            }
            guard !normalized.isEmpty,
                  !containsUnsafeScalars(normalized),
                  !containsForbiddenComponentChars(normalized),
                  !normalized.hasSuffix("."),
                  !normalized.hasSuffix(" "),
                  !isReservedDeviceName(normalized)
            else {
                return .failure(.invalid)
            }
            parts.append(normalized)
        }

        guard let leaf = parts.last, leaf.lowercased().hasSuffix(".md") else {
            return .failure(.invalid)
        }
        return .success(ParsedHref(components: parts, fragment: fragment))
    }

    private static func walkWithoutSymlinks(
        root: URL,
        relativeComponents: [String],
        fragment: String
    ) -> Result<ResolvedNestedMarkdown, ShellErrorCode> {
        var current = root
        let fm = FileManager.default

        for (index, comp) in relativeComponents.enumerated() {
            current = current.appendingPathComponent(comp)
            var st = stat()
            guard lstat(current.path, &st) == 0 else {
                return errno == ENOENT ? .failure(.notFound) : .failure(.io)
            }
            let fileType = st.st_mode & S_IFMT
            if fileType == S_IFLNK {
                return .failure(.outsideRoot)
            }
            let isLeaf = index == relativeComponents.count - 1
            if isLeaf {
                guard fileType == S_IFREG else {
                    return .failure(.invalid)
                }
            } else {
                guard fileType == S_IFDIR else {
                    return .failure(.notFound)
                }
            }
        }

        let canonicalTarget = current.standardizedFileURL.resolvingSymlinksInPath()
        guard relativeComponentsOf(canonicalTarget, inside: root) != nil else {
            return .failure(.outsideRoot)
        }
        guard fm.isReadableFile(atPath: canonicalTarget.path) else {
            return .failure(.io)
        }

        do {
            _ = try MarkdownDocumentPolicy.load(fileURL: URL(fileURLWithPath: canonicalTarget.path))
        } catch let err as MarkdownDocumentPolicyError {
            switch err {
            case .fileTooLarge: return .failure(.tooLarge)
            case .invalidUTF8: return .failure(.decode)
            case .unsupportedExtension, .notFileURL, .notRegularFile: return .failure(.invalid)
            case .changedOnDisk: return .failure(.conflict)
            }
        } catch {
            return .failure(.io)
        }

        return .success(ResolvedNestedMarkdown(fileURL: canonicalTarget, fragment: fragment))
    }

    private static func relativeComponents(of directory: URL, inside root: URL) -> [String]? {
        relativeComponentsOf(directory, inside: root)
    }

    private static func relativeComponentsOf(_ url: URL, inside root: URL) -> [String]? {
        let rootComps = root.standardizedFileURL.pathComponents
        let urlComps = url.standardizedFileURL.pathComponents
        guard urlComps.count >= rootComps.count else { return nil }
        for i in 0..<rootComps.count {
            if urlComps[i] != rootComps[i] {
                return nil
            }
        }
        return Array(urlComps.dropFirst(rootComps.count))
    }

    private static func strictSinglePercentDecode(_ input: String) -> String? {
        let utf8 = Array(input.utf8)
        var out: [UInt8] = []
        out.reserveCapacity(utf8.count)
        var i = 0
        while i < utf8.count {
            if utf8[i] == 0x25 { // '%'
                guard i + 2 < utf8.count,
                      let hi = hexValue(utf8[i + 1]),
                      let lo = hexValue(utf8[i + 2])
                else {
                    return nil
                }
                let decoded = (hi << 4) | lo
                if decoded == 0x25 { // Reject double-encoded '%25'
                    return nil
                }
                out.append(decoded)
                i += 3
            } else {
                out.append(utf8[i])
                i += 1
            }
        }
        guard let str = String(bytes: out, encoding: .utf8) else {
            return nil
        }
        return str
    }

    private static func hexValue(_ byte: UInt8) -> UInt8? {
        switch byte {
        case 0x30...0x39: return byte - 0x30
        case 0x41...0x46: return byte - 0x41 + 10
        case 0x61...0x66: return byte - 0x61 + 10
        default: return nil
        }
    }

    private static func containsUnsafeScalars(_ s: String) -> Bool {
        for scalar in s.unicodeScalars {
            let v = scalar.value
            if v <= 0x1F || (v >= 0x7F && v <= 0x9F) || v == 0x5C { // control chars + backslash
                return true
            }
        }
        return false
    }

    private static func containsForbiddenComponentChars(_ s: String) -> Bool {
        let forbidden: Set<Character> = ["/", ":", "?", "#", "%", "*", "\"", "<", ">", "|"]
        return s.contains(where: { forbidden.contains($0) })
    }

    private static func isReservedDeviceName(_ s: String) -> Bool {
        let ns = s as NSString
        return reservedDeviceRegex.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) != nil
    }
}
