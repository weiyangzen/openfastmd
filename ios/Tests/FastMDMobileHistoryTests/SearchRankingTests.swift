import Foundation
import XCTest
@testable import FastMDMobileHistory

final class SearchRankingTests: XCTestCase {
    private struct RankingFixture: Decodable {
        struct Spec: Decodable {
            let k: Int
            let k1: Double
            let b: Double
        }
        struct TokenizeCase: Decodable {
            let text: String
            let tokens: [String]
        }
        struct QueryCase: Decodable {
            let id: String
            let text: String
            let expected: [String]
            let scores: [Double]
        }

        let spec: Spec
        let tokenize_cases: [TokenizeCase]
        let documents: [SearchDocumentInput]
        let queries: [QueryCase]
    }

    func testTokenizerMatchesFixtureCasesAndEdgeBoundaries() {
        let cases: [(String, [String])] = [
            ("FastMD 预览 Markdown", ["fastmd", "预览", "markdown"]),
            ("ＦａｓｔＭＤ２", ["fastmd2"]),
            ("行为树", ["行为", "为树"]),
            ("图", ["图"]),
            ("Tab键", ["tab", "键"]),
            ("e-mail, v1.2!", ["e", "mail", "v1", "2"]),
            ("ひらがなカタカナ", ["ひら", "らが", "がな", "なカ", "カタ", "タカ", "カナ"]),
            ("BM25：离线", ["bm25", "离线"]),
        ]
        for (input, expected) in cases {
            XCTAssertEqual(SearchTokenizer.tokenize(input), expected, "Tokenization mismatch for \(input)")
        }

        // Title/body concatenation must not merge CJK runs across the title-body boundary.
        let boundaryIndex = BM25SearchIndex(documents: [
            SearchDocumentInput(id: "split", title: "行为", body: "树"),
            SearchDocumentInput(id: "merged", title: "行为树", body: ""),
        ])
        XCTAssertEqual(boundaryIndex.query("为树", limit: 5).map(\.id), ["merged"])
    }

    func testGoldenSearchRankFixtureTokenizationAndQueries() throws {
        let fixtureURL = goldenSearchFixtureURL()
        let data = try Data(contentsOf: fixtureURL)
        let fixture = try JSONDecoder().decode(RankingFixture.self, from: data)

        for tokenizeCase in fixture.tokenize_cases {
            XCTAssertEqual(
                SearchTokenizer.tokenize(tokenizeCase.text),
                tokenizeCase.tokens,
                "Fixture tokenize mismatch for \(tokenizeCase.text)"
            )
        }

        let params = BM25Parameters(k1: fixture.spec.k1, b: fixture.spec.b, tieEpsilon: 1e-9)
        let index = BM25SearchIndex(documents: fixture.documents, parameters: params)
        XCTAssertEqual(index.documentCount, fixture.documents.count)

        for queryCase in fixture.queries {
            let hits = index.query(queryCase.text, limit: fixture.spec.k)
            XCTAssertEqual(
                hits.map(\.id),
                queryCase.expected,
                "Ranking order mismatch for \(queryCase.id) (\(queryCase.text))"
            )
            XCTAssertEqual(hits.count, queryCase.scores.count, "Hit count mismatch for \(queryCase.id)")
            for (idx, hit) in hits.enumerated() {
                XCTAssertLessThan(
                    abs(hit.score - queryCase.scores[idx]),
                    1e-6,
                    "Score mismatch for \(queryCase.id) rank \(idx)"
                )
            }
        }
    }

    func testTriePrefixLookupTrailingSpaceAndTieBreaking() {
        var trie = TriePrefixIndex()
        trie.insert(contentsOf: ["diagnostics", "diagram", "diagrams", "dark"])
        XCTAssertEqual(trie.terms(withPrefix: "diag"), ["diagnostics", "diagram", "diagrams"])
        XCTAssertEqual(trie.terms(withPrefix: ""), [])
        XCTAssertEqual(trie.terms(withPrefix: "zzz"), [])

        let docs = [
            SearchDocumentInput(id: "b-doc", title: "Note", body: "diagram alpha"),
            SearchDocumentInput(id: "a-doc", title: "Note", body: "diagram alpha"),
            SearchDocumentInput(id: "c-doc", title: "Note", body: "diagrams beta"),
        ]
        let index = BM25SearchIndex(documents: docs)

        // Trailing space treats "diagram" as an exact full term; exact ties within 1e-9 sort by id ascending.
        let tied = index.query("diagram ", limit: 5)
        XCTAssertEqual(tied.map(\.id), ["a-doc", "b-doc"])

        // Without trailing space, "diagram" is also a prefix matching "diagrams" (higher IDF -> c-doc first).
        XCTAssertEqual(index.query("diagram", limit: 5).map(\.id), ["c-doc", "a-doc", "b-doc"])

        // Trailing space suppresses prefix matching so "diag " only matches exact "diag" (none).
        XCTAssertEqual(index.query("diag ", limit: 5), [])
        // Without trailing space, "diag" matches prefix across all three.
        XCTAssertEqual(index.query("diag", limit: 5).count, 3)

        // Empty and zero-length indices fail gracefully without NaN.
        let emptyIndex = BM25SearchIndex(documents: [])
        XCTAssertEqual(emptyIndex.query("diagram", limit: 5), [])
        let blankIndex = BM25SearchIndex(documents: [SearchDocumentInput(id: "empty", title: "---", body: "...")])
        XCTAssertEqual(blankIndex.query("diagram", limit: 5), [])
    }

    func testSharedTokenizerProducesInDocumentHighlightRanges() {
        let blockText = "FastMD renders 行为树 and Diagrams offline."
        let ranges = SearchTokenizer.highlightRanges(in: blockText, query: "ＦａｓｔＭＤ 行为")
        let nsText = blockText as NSString
        let matchedSlices = ranges.map {
            nsText.substring(with: NSRange(location: $0.startUTF16Offset, length: $0.lengthUTF16))
        }
        XCTAssertEqual(matchedSlices, ["FastMD", "行为"])
    }

    private func goldenSearchFixtureURL() -> URL {
        var cursor = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while cursor.path != "/" {
            let candidate = cursor
                .appendingPathComponent("Tests", isDirectory: true)
                .appendingPathComponent("acceptance", isDirectory: true)
                .appendingPathComponent("golden", isDirectory: true)
                .appendingPathComponent("search_rank_fixture.json", isDirectory: false)
            if FileManager.default.fileExists(atPath: candidate.path) {
                return candidate
            }
            cursor = cursor.deletingLastPathComponent()
        }
        fatalError("Unable to locate Tests/acceptance/golden/search_rank_fixture.json")
    }
}
