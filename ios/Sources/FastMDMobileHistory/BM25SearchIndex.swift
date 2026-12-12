import Foundation

public struct SearchDocumentInput: Equatable, Codable, Sendable {
    public let id: String
    public let title: String
    public let body: String

    public init(id: String, title: String, body: String) {
        self.id = id
        self.title = title
        self.body = body
    }
}

public struct SearchHit: Equatable, Codable, Sendable {
    public let id: String
    public let score: Double

    public init(id: String, score: Double) {
        self.id = id
        self.score = score
    }
}

public struct BM25Parameters: Equatable, Codable, Sendable {
    public let k1: Double
    public let b: Double
    public let tieEpsilon: Double

    public static let standard = BM25Parameters(k1: 1.2, b: 0.75, tieEpsilon: 1e-9)

    public init(k1: Double = 1.2, b: Double = 0.75, tieEpsilon: Double = 1e-9) {
        self.k1 = k1
        self.b = b
        self.tieEpsilon = tieEpsilon
    }
}

/// Deterministic offline BM25 + Trie prefix search index matching the cross-language ranking specification.
public struct BM25SearchIndex: Equatable, Codable, Sendable {
    public let parameters: BM25Parameters
    public private(set) var documentCount: Int
    public private(set) var averageDocumentLength: Double
    public private(set) var trie: TriePrefixIndex

    private var documentIDs: [String]
    private var documentLengths: [String: Int]
    private var termFrequenciesByDoc: [String: [String: Int]]
    private var documentFrequencies: [String: Int]

    public init(documents: [SearchDocumentInput] = [], parameters: BM25Parameters = .standard) {
        self.parameters = parameters

        var dedupedDocs: [String: SearchDocumentInput] = [:]
        var orderedIDs: [String] = []
        for doc in documents {
            if dedupedDocs[doc.id] == nil {
                orderedIDs.append(doc.id)
            }
            dedupedDocs[doc.id] = doc
        }

        var lengths: [String: Int] = [:]
        var tfByDoc: [String: [String: Int]] = [:]
        var df: [String: Int] = [:]
        var trie = TriePrefixIndex()
        var totalLength = 0

        for docID in orderedIDs {
            guard let doc = dedupedDocs[docID] else { continue }
            // Tokenize title and body separately so CJK boundaries never fuse across title/body.
            let tokens = SearchTokenizer.tokenize(doc.title) + SearchTokenizer.tokenize(doc.body)
            lengths[docID] = tokens.count
            totalLength += tokens.count

            var tf: [String: Int] = [:]
            for token in tokens {
                tf[token, default: 0] += 1
            }
            tfByDoc[docID] = tf

            for term in tf.keys {
                df[term, default: 0] += 1
                trie.insert(term)
            }
        }

        self.documentIDs = orderedIDs
        self.documentCount = orderedIDs.count
        self.averageDocumentLength = orderedIDs.isEmpty ? 0.0 : Double(totalLength) / Double(orderedIDs.count)
        self.documentLengths = lengths
        self.termFrequenciesByDoc = tfByDoc
        self.documentFrequencies = df
        self.trie = trie
    }

    public var vocabularyCount: Int {
        trie.termCount
    }

    public func score(term: String, inDocument documentID: String) -> Double {
        guard documentCount > 0,
              averageDocumentLength > 0.0,
              let tf = termFrequenciesByDoc[documentID]?[term],
              tf > 0,
              let df = documentFrequencies[term],
              let dl = documentLengths[documentID] else {
            return 0.0
        }

        let n = Double(documentCount)
        let idf = log(1.0 + (n - Double(df) + 0.5) / (Double(df) + 0.5))
        let tfDouble = Double(tf)
        let k1 = parameters.k1
        let b = parameters.b
        let denom = tfDouble + k1 * (1.0 - b + b * Double(dl) / averageDocumentLength)
        return idf * (tfDouble * (k1 + 1.0)) / denom
    }

    public func query(_ text: String, limit k: Int = 5) -> [SearchHit] {
        guard documentCount > 0, averageDocumentLength > 0.0, k > 0 else { return [] }

        let (fullTerms, prefixTerm) = SearchTokenizer.parseQuery(text)
        guard !fullTerms.isEmpty || prefixTerm != nil else { return [] }

        let expandedPrefixTerms = prefixTerm.map { trie.terms(withPrefix: $0) } ?? []
        guard !fullTerms.isEmpty || !expandedPrefixTerms.isEmpty else { return [] }

        var scored: [SearchHit] = []
        scored.reserveCapacity(documentIDs.count)

        for docID in documentIDs {
            var total = 0.0
            for term in fullTerms {
                total += score(term: term, inDocument: docID)
            }
            if !expandedPrefixTerms.isEmpty {
                var bestPrefix = 0.0
                for candidate in expandedPrefixTerms {
                    let s = score(term: candidate, inDocument: docID)
                    if s > bestPrefix {
                        bestPrefix = s
                    }
                }
                total += bestPrefix
            }
            if total > 0.0 {
                scored.append(SearchHit(id: docID, score: total))
            }
        }

        return Self.rankedTopK(scored, limit: k, epsilon: parameters.tieEpsilon)
    }

    private static func rankedTopK(_ hits: [SearchHit], limit k: Int, epsilon: Double) -> [SearchHit] {
        guard !hits.isEmpty else { return [] }

        // First apply a strict weak order (exact score desc, then id asc).
        let exactSorted = hits.sorted { lhs, rhs in
            if lhs.score != rhs.score {
                return lhs.score > rhs.score
            }
            return lhs.id < rhs.id
        }

        // Group runs whose scores fall within tieEpsilon, then sort each tie group by id ascending.
        var result: [SearchHit] = []
        result.reserveCapacity(exactSorted.count)
        var groupStart = 0

        while groupStart < exactSorted.count {
            let anchorScore = exactSorted[groupStart].score
            var groupEnd = groupStart + 1
            while groupEnd < exactSorted.count && (anchorScore - exactSorted[groupEnd].score) <= epsilon {
                groupEnd += 1
            }
            if groupEnd - groupStart == 1 {
                result.append(exactSorted[groupStart])
            } else {
                let tieSorted = exactSorted[groupStart..<groupEnd].sorted { $0.id < $1.id }
                result.append(contentsOf: tieSorted)
            }
            groupStart = groupEnd
        }

        return Array(result.prefix(k))
    }
}
