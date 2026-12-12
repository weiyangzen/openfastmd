import Foundation
import Testing
@testable import FastMD

@Suite
struct ProbeTests {
    @Test
    func acceptanceProbe() throws {
        guard let inPath = ProcessInfo.processInfo.environment["FASTMD_PROBE_IN"],
              !inPath.isEmpty
        else {
            return
        }
        guard let outPath = ProcessInfo.processInfo.environment["FASTMD_PROBE_OUT"],
              !outPath.isEmpty
        else {
            Issue.record("FASTMD_PROBE_OUT must be set when FASTMD_PROBE_IN is set")
            return
        }

        let inData = try Data(contentsOf: URL(fileURLWithPath: inPath))
        guard let req = try JSONSerialization.jsonObject(with: inData, options: []) as? [String: Any],
              let op = req["op"] as? String
        else {
            Issue.record("Malformed probe input JSON")
            return
        }

        let outputObj: [String: Any]
        switch op {
        case "wire":
            let cases = req["cases"] as? [[String: Any]] ?? []
            let results: [[String: Any]] = cases.map { item in
                let name = item["name"] as? String ?? ""
                let kind = item["kind"] as? String ?? ""
                let valid = item["value"].map { WireFormatCodec.validate(kind: kind, value: $0).ok } ?? false
                return ["name": name, "valid": valid]
            }
            outputObj = ["cases": results]

        case "save":
            let cases = req["cases"] as? [[String: Any]] ?? []
            var results: [[String: Any]] = []
            for item in cases {
                let name = item["name"] as? String ?? ""
                let text = item["text"] as? String ?? ""
                guard let editObj = item["edit"],
                      let expObj = item["expectedFingerprint"],
                      let diskObj = item["diskFingerprint"],
                      let editData = try? JSONSerialization.data(withJSONObject: editObj, options: []),
                      let edit = try? JSONDecoder().decode(WireDocumentEdit.self, from: editData),
                      let expData = try? JSONSerialization.data(withJSONObject: expObj, options: []),
                      let expectedFp = try? JSONDecoder().decode(WireFingerprint.self, from: expData),
                      let diskData = try? JSONSerialization.data(withJSONObject: diskObj, options: []),
                      let diskFp = try? JSONDecoder().decode(WireFingerprint.self, from: diskData)
                else {
                    results.append(["name": name, "status": "rejected", "text": text])
                    continue
                }
                let outcome = DocumentBridgeService.evaluateSaveProbe(
                    text: text,
                    edit: edit,
                    expectedFingerprint: expectedFp,
                    diskFingerprint: diskFp
                )
                results.append(["name": name, "status": outcome.status.rawValue, "text": outcome.text])
            }
            outputObj = ["cases": results]

        default:
            Issue.record("Unsupported probe op: \(op)")
            return
        }

        let outData = try JSONSerialization.data(withJSONObject: outputObj, options: [.sortedKeys])
        try outData.write(to: URL(fileURLWithPath: outPath), options: .atomic)
    }
}
