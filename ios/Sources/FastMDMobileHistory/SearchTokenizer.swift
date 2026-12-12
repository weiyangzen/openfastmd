import FastMDMobileCore
import Foundation

public enum SearchTokenClass: String, Equatable, Sendable {
    case word
    case cjk
}

public struct SearchTokenRun: Equatable, Sendable {
    public let kind: SearchTokenClass
    public let text: String
}

/// Deterministic offline tokenizer shared by history/library BM25 ranking and in-document term highlighting.
public enum SearchTokenizer {
    /// Applies NFKC compatibility composition and Unicode lower-casing.
    public static func normalize(_ text: String) -> String {
        text.precomposedStringWithCompatibilityMapping.lowercased()
    }

    public static func classify(_ scalar: Unicode.Scalar) -> SearchTokenClass? {
        let value = scalar.value
        if (0x61...0x7A).contains(value) || (0x30...0x39).contains(value) {
            return .word
        }
        if (0x3040...0x30FF).contains(value)
            || (0x3400...0x4DBF).contains(value)
            || (0x4E00...0x9FFF).contains(value)
        {
            return .cjk
        }
        return nil
    }

    public static func endsWithWordScalar(_ normalizedText: String) -> Bool {
        guard let last = normalizedText.unicodeScalars.last else { return false }
        return classify(last) == .word
    }

    /// Splits text into maximal `[a-z0-9]` word runs and CJK runs after NFKC normalization and lower-casing.
    public static func runs(_ text: String) -> [SearchTokenRun] {
        let normalized = normalize(text)
        var result: [SearchTokenRun] = []
        var currentKind: SearchTokenClass?
        var currentScalars: [Unicode.Scalar] = []

        func flush() {
            guard let kind = currentKind, !currentScalars.isEmpty else { return }
            result.append(SearchTokenRun(kind: kind, text: String(String.UnicodeScalarView(currentScalars))))
            currentScalars.removeAll(keepingCapacity: true)
        }

        for scalar in normalized.unicodeScalars {
            let nextKind = classify(scalar)
            if nextKind != currentKind {
                flush()
                currentKind = nextKind
            }
            if nextKind != nil {
                currentScalars.append(scalar)
            }
        }
        flush()
        return result
    }

    /// Emits word tokens directly and single-char or overlapping bigrams for CJK runs.
    public static func tokenize(_ text: String) -> [String] {
        var tokens: [String] = []
        for run in runs(text) {
            if run.kind == .word {
                tokens.append(run.text)
                continue
            }
            let scalars = Array(run.text.unicodeScalars)
            if scalars.count == 1 {
                tokens.append(run.text)
            } else if scalars.count > 1 {
                tokens.reserveCapacity(tokens.count + scalars.count - 1)
                for idx in 0..<(scalars.count - 1) {
                    let bigram = String(String.UnicodeScalarView([scalars[idx], scalars[idx + 1]]))
                    tokens.append(bigram)
                }
            }
        }
        return tokens
    }

    /// Parses a query into deduplicated full terms in first-occurrence order and an optional trailing word prefix.
    public static func parseQuery(_ text: String) -> (fullTerms: [String], prefix: String?) {
        let normalized = normalize(text)
        let tokens = tokenize(text)
        guard !tokens.isEmpty else { return ([], nil) }

        let prefix: String? = endsWithWordScalar(normalized) ? tokens.last : nil
        let rawFull = prefix == nil ? tokens : Array(tokens.dropLast())

        var seen = Set<String>()
        var fullTerms: [String] = []
        for token in rawFull where seen.insert(token).inserted {
            fullTerms.append(token)
        }
        return (fullTerms, prefix)
    }

    /// Distinct terms for in-document term highlighting using the shared tokenizer.
    public static func highlightTerms(forQuery query: String) -> [String] {
        var seen = Set<String>()
        var terms: [String] = []
        for token in tokenize(query) where seen.insert(token).inserted {
            terms.append(token)
        }
        return terms
    }

    /// Finds UTF-16 match ranges in `text` for tokenized terms of `query`.
    public static func highlightRanges(in text: String, query: String) -> [IOSReaderSearchTextRange] {
        let terms = highlightTerms(forQuery: query)
        guard !terms.isEmpty, !text.isEmpty else { return [] }

        let nsText = text as NSString
        var ranges: [IOSReaderSearchTextRange] = []
        for term in terms {
            var searchRange = NSRange(location: 0, length: nsText.length)
            while searchRange.location < nsText.length {
                let found = nsText.range(
                    of: term,
                    options: [.caseInsensitive, .widthInsensitive],
                    range: searchRange
                )
                if found.location == NSNotFound || found.length == 0 {
                    break
                }
                ranges.append(IOSReaderSearchTextRange(startUTF16Offset: found.location, lengthUTF16: found.length))
                let nextLoc = found.location + found.length
                searchRange = NSRange(location: nextLoc, length: nsText.length - nextLoc)
            }
        }

        return mergeOverlappingRanges(ranges)
    }

    private static func mergeOverlappingRanges(_ ranges: [IOSReaderSearchTextRange]) -> [IOSReaderSearchTextRange] {
        let sorted = ranges.sorted {
            if $0.startUTF16Offset != $1.startUTF16Offset {
                return $0.startUTF16Offset < $1.startUTF16Offset
            }
            return $0.lengthUTF16 > $1.lengthUTF16
        }
        var merged: [IOSReaderSearchTextRange] = []
        for range in sorted {
            if let last = merged.last, range.startUTF16Offset <= last.endUTF16Offset {
                let newEnd = max(last.endUTF16Offset, range.endUTF16Offset)
                merged[merged.count - 1] = IOSReaderSearchTextRange(
                    startUTF16Offset: last.startUTF16Offset,
                    lengthUTF16: newEnd - last.startUTF16Offset
                )
            } else {
                merged.append(range)
            }
        }
        return merged
    }
}
