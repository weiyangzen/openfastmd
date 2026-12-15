import Foundation

struct MarkdownDocumentFingerprint: Equatable, Sendable {
    let contentModificationDate: Date?
    let fileSize: Int

    static func capture(for fileURL: URL) -> MarkdownDocumentFingerprint? {
        guard let values = try? fileURL.resourceValues(forKeys: [
            .contentModificationDateKey,
            .fileSizeKey,
            .isRegularFileKey,
        ]), values.isRegularFile == true, let fileSize = values.fileSize else {
            return nil
        }
        return MarkdownDocumentFingerprint(
            contentModificationDate: values.contentModificationDate,
            fileSize: fileSize
        )
    }

    func matches(fileURL: URL) -> Bool {
        Self.capture(for: fileURL) == self
    }
}

struct LoadedMarkdownDocument: Sendable {
    let fileURL: URL
    let markdown: String
    let fingerprint: MarkdownDocumentFingerprint
    let byteCount: Int
}

enum MarkdownDocumentPolicyError: LocalizedError, Equatable {
    case notFileURL
    case unsupportedExtension
    case notRegularFile
    case fileTooLarge(actual: Int, maximum: Int)
    case invalidUTF8
    case changedOnDisk

    var errorDescription: String? {
        switch self {
        case .notFileURL:
            return "The selected Markdown document is not a local file."
        case .unsupportedExtension:
            return "FastMD only previews files whose extension is .md."
        case .notRegularFile:
            return "The selected Markdown path is not a readable regular file."
        case .fileTooLarge(let actual, let maximum):
            return "The Markdown document is too large (\(actual) bytes; limit \(maximum) bytes)."
        case .invalidUTF8:
            return "The Markdown document is not valid UTF-8."
        case .changedOnDisk:
            return "The file changed on disk after it was opened; reload it before saving."
        }
    }
}

enum MarkdownDocumentPolicy {
    static let maximumByteCount = 8 * 1024 * 1024
    static let supportedExtensions: Set<String> = ["md", "markdown", "mdown", "mkd"]

    static func isSupportedMarkdownExtension(_ pathExtension: String) -> Bool {
        supportedExtensions.contains(pathExtension.lowercased())
    }

    static func load(fileURL: URL) throws -> LoadedMarkdownDocument {
        let normalizedURL = try validatedURL(fileURL)
        let initialFingerprint = try validatedFingerprint(for: normalizedURL)
        guard initialFingerprint.fileSize <= maximumByteCount else {
            throw MarkdownDocumentPolicyError.fileTooLarge(
                actual: initialFingerprint.fileSize,
                maximum: maximumByteCount
            )
        }

        let data = try boundedRead(from: normalizedURL)
        guard data.count <= maximumByteCount else {
            throw MarkdownDocumentPolicyError.fileTooLarge(
                actual: data.count,
                maximum: maximumByteCount
            )
        }
        guard let markdown = String(data: data, encoding: .utf8) else {
            throw MarkdownDocumentPolicyError.invalidUTF8
        }

        let finalFingerprint = try validatedFingerprint(for: normalizedURL)
        guard finalFingerprint.fileSize == data.count else {
            throw MarkdownDocumentPolicyError.changedOnDisk
        }

        return LoadedMarkdownDocument(
            fileURL: normalizedURL,
            markdown: markdown,
            fingerprint: finalFingerprint,
            byteCount: data.count
        )
    }

    static func save(
        markdown: String,
        to fileURL: URL,
        expectedFingerprint: MarkdownDocumentFingerprint,
        expectedMarkdown: String
    ) throws -> MarkdownDocumentFingerprint {
        let normalizedURL = try validatedURL(fileURL)
        let currentDocument = try load(fileURL: normalizedURL)
        guard currentDocument.fingerprint == expectedFingerprint,
              currentDocument.markdown == expectedMarkdown
        else {
            throw MarkdownDocumentPolicyError.changedOnDisk
        }

        let data = Data(markdown.utf8)
        guard data.count <= maximumByteCount else {
            throw MarkdownDocumentPolicyError.fileTooLarge(
                actual: data.count,
                maximum: maximumByteCount
            )
        }
        try data.write(to: normalizedURL, options: .atomic)
        return try validatedFingerprint(for: normalizedURL)
    }

    static func validatedURL(_ fileURL: URL) throws -> URL {
        guard fileURL.isFileURL else {
            throw MarkdownDocumentPolicyError.notFileURL
        }
        let normalizedURL = fileURL.standardizedFileURL.resolvingSymlinksInPath()
        guard isSupportedMarkdownExtension(normalizedURL.pathExtension) else {
            throw MarkdownDocumentPolicyError.unsupportedExtension
        }
        _ = try validatedFingerprint(for: normalizedURL)
        return normalizedURL
    }

    private static func validatedFingerprint(for fileURL: URL) throws -> MarkdownDocumentFingerprint {
        let values: URLResourceValues
        do {
            values = try fileURL.resourceValues(forKeys: [
                .contentModificationDateKey,
                .fileSizeKey,
                .isRegularFileKey,
            ])
        } catch {
            throw MarkdownDocumentPolicyError.notRegularFile
        }
        guard values.isRegularFile == true, let fileSize = values.fileSize else {
            throw MarkdownDocumentPolicyError.notRegularFile
        }
        return MarkdownDocumentFingerprint(
            contentModificationDate: values.contentModificationDate,
            fileSize: fileSize
        )
    }

    private static func boundedRead(from fileURL: URL) throws -> Data {
        let handle: FileHandle
        do {
            handle = try FileHandle(forReadingFrom: fileURL)
        } catch {
            throw MarkdownDocumentPolicyError.notRegularFile
        }
        defer { try? handle.close() }

        let readLimit = maximumByteCount + 1
        var data = Data()
        while data.count < readLimit {
            let remaining = min(64 * 1024, readLimit - data.count)
            guard let chunk = try handle.read(upToCount: remaining), !chunk.isEmpty else {
                break
            }
            data.append(chunk)
        }
        return data
    }
}
