import Foundation
import StoreKit

/// Neutral Info.plist-driven StoreKit 2 entitlement service for macOS.
/// Product identifiers are supplied solely via `FastMDStoreProducts` in Info.plist
/// so the open host contains zero proprietary product identifiers.
@MainActor
final class StoreKitEntitlementService {
    static let shared = StoreKitEntitlementService()

    private var cachedProducts: [Product] = []
    private var updatesTask: Task<Void, Never>?

    private init() {}

    static func configuredProductIDs(bundle: Bundle = .main) -> [String] {
        guard let raw = bundle.object(forInfoDictionaryKey: "FastMDStoreProducts") as? [String] else {
            return []
        }
        return raw.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    func startTransactionListenerIfNeeded() {
        guard updatesTask == nil, !Self.configuredProductIDs().isEmpty else { return }
        updatesTask = Task.detached(priority: .background) {
            for await verification in Transaction.updates {
                if case .verified(let transaction) = verification {
                    await transaction.finish()
                }
            }
        }
    }

    func currentStatus(bundle: Bundle = .main) async -> [String: Any] {
        let productIDs = Self.configuredProductIDs(bundle: bundle)
        guard !productIDs.isEmpty else {
            return [
                "tier": "pro",
                "source": "license",
                "products": [] as [[String: Any]],
            ]
        }

        startTransactionListenerIfNeeded()
        await refreshCatalog(productIDs: productIDs)
        let activeIDs = await verifiedActiveProductIDs(matching: Set(productIDs))
        return makeStatusPayload(isPro: !activeIDs.isEmpty, source: "store")
    }

    func purchase(productId: String, bundle: Bundle = .main) async -> [String: Any] {
        let productIDs = Self.configuredProductIDs(bundle: bundle)
        guard productIDs.contains(productId) else {
            return makeStatusPayload(isPro: false, source: "store")
        }

        await refreshCatalog(productIDs: productIDs)
        guard let product = cachedProducts.first(where: { $0.id == productId }) else {
            return makeStatusPayload(isPro: false, source: "store")
        }

        do {
            let outcome = try await product.purchase()
            switch outcome {
            case .success(let verification):
                if case .verified(let transaction) = verification {
                    await transaction.finish()
                }
            case .userCancelled, .pending:
                break
            @unknown default:
                break
            }
        } catch {
            RuntimeLogger.log("StoreKit purchase error: \(error.localizedDescription)")
        }

        let activeIDs = await verifiedActiveProductIDs(matching: Set(productIDs))
        return makeStatusPayload(isPro: !activeIDs.isEmpty, source: "store")
    }

    func restore(bundle: Bundle = .main) async -> [String: Any] {
        let productIDs = Self.configuredProductIDs(bundle: bundle)
        guard !productIDs.isEmpty else {
            return ["tier": "pro", "source": "license", "products": [] as [[String: Any]]]
        }
        try? await AppStore.sync()
        await refreshCatalog(productIDs: productIDs)
        let activeIDs = await verifiedActiveProductIDs(matching: Set(productIDs))
        return makeStatusPayload(isPro: !activeIDs.isEmpty, source: "store")
    }

    private func refreshCatalog(productIDs: [String]) async {
        if !cachedProducts.isEmpty { return }
        if let fetched = try? await Product.products(for: productIDs) {
            cachedProducts = fetched.sorted { $0.price > $1.price }
        }
    }

    private func verifiedActiveProductIDs(matching allowed: Set<String>) async -> Set<String> {
        var found: Set<String> = []
        for await verification in Transaction.currentEntitlements {
            if case .verified(let transaction) = verification,
               transaction.revocationDate == nil,
               allowed.contains(transaction.productID)
            {
                found.insert(transaction.productID)
            }
        }
        return found
    }

    private func makeStatusPayload(isPro: Bool, source: String) -> [String: Any] {
        let productsPayload: [[String: Any]] = cachedProducts.map { p in
            [
                "id": p.id,
                "displayName": p.displayName,
                "displayPrice": p.displayPrice,
                "kind": p.type == .autoRenewable ? "subscription" : "lifetime",
            ]
        }
        return [
            "tier": isPro ? "pro" : "free",
            "source": source,
            "products": productsPayload,
        ]
    }
}
