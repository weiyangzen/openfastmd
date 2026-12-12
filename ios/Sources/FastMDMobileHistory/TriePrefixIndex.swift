import Foundation

/// Deterministic offline prefix tree (Trie) storing indexed vocabulary terms.
public struct TriePrefixIndex: Equatable, Codable, Sendable {
    private struct Node: Equatable, Codable, Sendable {
        var children: [String: Int] = [:]
        var isTerminal = false
    }

    private var nodes: [Node]
    public private(set) var termCount: Int

    public init() {
        self.nodes = [Node()]
        self.termCount = 0
    }

    public init<S: Sequence>(terms: S) where S.Element == String {
        self.init()
        insert(contentsOf: terms)
    }

    public var isEmpty: Bool {
        termCount == 0
    }

    public mutating func insert(_ term: String) {
        guard !term.isEmpty else { return }
        var nodeIndex = 0
        for scalar in term.unicodeScalars {
            let key = String(scalar)
            if let existing = nodes[nodeIndex].children[key] {
                nodeIndex = existing
            } else {
                let nextIndex = nodes.count
                nodes.append(Node())
                nodes[nodeIndex].children[key] = nextIndex
                nodeIndex = nextIndex
            }
        }
        if !nodes[nodeIndex].isTerminal {
            nodes[nodeIndex].isTerminal = true
            termCount += 1
        }
    }

    public mutating func insert<S: Sequence>(contentsOf terms: S) where S.Element == String {
        for term in terms {
            insert(term)
        }
    }

    /// Returns all indexed terms starting with `prefix`, sorted deterministically.
    public func terms(withPrefix prefix: String) -> [String] {
        guard !prefix.isEmpty else { return [] }
        var nodeIndex = 0
        for scalar in prefix.unicodeScalars {
            let key = String(scalar)
            guard let next = nodes[nodeIndex].children[key] else {
                return []
            }
            nodeIndex = next
        }

        var results: [String] = []
        var buffer = prefix
        collectTerms(from: nodeIndex, buffer: &buffer, into: &results)
        return results
    }

    private func collectTerms(from nodeIndex: Int, buffer: inout String, into results: inout [String]) {
        let node = nodes[nodeIndex]
        if node.isTerminal {
            results.append(buffer)
        }
        for key in node.children.keys.sorted() {
            guard let childIndex = node.children[key] else { continue }
            let savedEnd = buffer.endIndex
            buffer.append(contentsOf: key)
            collectTerms(from: childIndex, buffer: &buffer, into: &results)
            buffer.removeSubrange(savedEnd..<buffer.endIndex)
        }
    }
}
