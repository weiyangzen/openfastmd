import Foundation
import XCTest
@testable import FastMDMobileHistory

final class ProbeTests: XCTestCase {
    private struct ProbeRequest: Decodable {
        let op: String
        let fixture: ProbeFixture?
    }

    private struct ProbeFixture: Decodable {
        let spec: ProbeSpec?
        let documents: [SearchDocumentInput]
        let queries: [ProbeQuery]
    }

    private struct ProbeSpec: Decodable {
        let k: Int?
        let k1: Double?
        let b: Double?
    }

    private struct ProbeQuery: Decodable {
        let id: String
        let text: String
    }

    func testAcceptanceProbe() throws {
        guard let inPath = ProcessInfo.processInfo.environment["FASTMD_PROBE_IN"],
              !inPath.isEmpty else {
            return
        }
        guard let outPath = ProcessInfo.processInfo.environment["FASTMD_PROBE_OUT"],
              !outPath.isEmpty else {
            XCTFail("FASTMD_PROBE_OUT must be set when FASTMD_PROBE_IN is set")
            return
        }

        let inData = try Data(contentsOf: URL(fileURLWithPath: inPath))
        let request = try JSONDecoder().decode(ProbeRequest.self, from: inData)

        guard request.op == "rank", let fixture = request.fixture else {
            XCTFail("Unsupported probe op or missing fixture: \(request.op)")
            return
        }

        let k = fixture.spec?.k ?? 5
        let params = BM25Parameters(
            k1: fixture.spec?.k1 ?? BM25Parameters.standard.k1,
            b: fixture.spec?.b ?? BM25Parameters.standard.b,
            tieEpsilon: BM25Parameters.standard.tieEpsilon
        )
        let index = BM25SearchIndex(documents: fixture.documents, parameters: params)

        var results: [String: [String]] = [:]
        for query in fixture.queries {
            results[query.id] = index.query(query.text, limit: k).map(\.id)
        }

        let payload: [String: Any] = ["results": results]
        let outData = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        try outData.write(to: URL(fileURLWithPath: outPath), options: .atomic)
    }
}
