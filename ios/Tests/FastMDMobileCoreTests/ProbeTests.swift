import Foundation
import XCTest
@testable import FastMDMobileCore

final class ProbeTests: XCTestCase {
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
        guard let req = try JSONSerialization.jsonObject(with: inData, options: []) as? [String: Any],
              let op = req["op"] as? String else {
            XCTFail("Malformed probe input JSON")
            return
        }

        let outputObj: [String: Any]
        switch op {
        case "fences":
            let docs = req["documents"] as? [[String: Any]] ?? []
            let outDocs: [[String: Any]] = docs.map { doc in
                let name = doc["name"] as? String ?? ""
                let markdown = doc["markdown"] as? String ?? ""
                let fences = DiagramFenceCodec.extractDiagramFences(from: markdown).map { fence -> [String: Any] in
                    ["lang": fence.lang.rawValue, "startLine": fence.startLine, "endLine": fence.endLine]
                }
                return ["name": name, "fences": fences]
            }
            outputObj = ["documents": outDocs]

        case "wire":
            let cases = req["cases"] as? [[String: Any]] ?? []
            let outCases: [[String: Any]] = cases.map { entry in
                let name = entry["name"] as? String ?? ""
                let kind = entry["kind"] as? String ?? ""
                let valid: Bool
                if let value = entry["value"] {
                    valid = WireFormatCodec.validate(kind: kind, value: value).ok
                } else {
                    valid = false
                }
                return ["name": name, "valid": valid]
            }
            outputObj = ["cases": outCases]

        default:
            XCTFail("Unsupported probe op: \(op)")
            return
        }

        let outData = try JSONSerialization.data(withJSONObject: outputObj, options: [.sortedKeys])
        try outData.write(to: URL(fileURLWithPath: outPath), options: .atomic)
    }
}
