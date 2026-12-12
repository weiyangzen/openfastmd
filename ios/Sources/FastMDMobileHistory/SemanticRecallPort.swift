import Foundation

/// Optional local-only semantic recall hook preserved for future phases; disabled by default under strict offline rules.
public protocol SemanticRecallProvider: Sendable {
    var isEnabled: Bool { get }
    var providerID: String { get }
    func recallCandidates(for query: String, limit: Int) -> [SearchHit]
}

public struct SemanticRecallConfiguration: Equatable, Codable, Sendable {
    public let isEnabled: Bool
    public let allowsNetworkDownloads: Bool

    public static let disabledDefault = SemanticRecallConfiguration(
        isEnabled: false,
        allowsNetworkDownloads: false
    )

    public init(isEnabled: Bool = false, allowsNetworkDownloads: Bool = false) {
        self.isEnabled = isEnabled
        // Offline policy forbids remote model downloads regardless of toggle.
        self.allowsNetworkDownloads = false && allowsNetworkDownloads
    }
}

public struct DisabledSemanticRecallProvider: SemanticRecallProvider, Equatable, Sendable {
    public let isEnabled = false
    public let providerID = "disabled-offline-default"

    public init() {}

    public func recallCandidates(for query: String, limit: Int) -> [SearchHit] {
        []
    }
}
