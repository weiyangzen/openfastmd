import Foundation
import StoreKit

/// Neutral Info.plist-driven StoreKit 2 Universal Purchase entitlement controller for iOS.
/// Product IDs are injected solely via `FastMDStoreProducts` in Info.plist for store builds.
@MainActor
@available(iOS 15.0, *)
final class StoreKitEntitlementService: ObservableObject {
    @Published private(set) var isPro: Bool = false
    @Published private(set) var products: [Product] = []
    @Published private(set) var isBusy: Bool = false
    @Published var statusMessage: String?

    private var updatesTask: Task<Void, Never>?

    init(bundle: Bundle = .main) {
        let configured = Self.configuredProductIDs(bundle: bundle)
        if configured.isEmpty {
            self.isPro = true
        } else {
            startListener(allowed: Set(configured))
            Task { await refresh(bundle: bundle) }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    static func configuredProductIDs(bundle: Bundle = .main) -> [String] {
        guard let raw = bundle.object(forInfoDictionaryKey: "FastMDStoreProducts") as? [String] else {
            return []
        }
        return raw.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    func refresh(bundle: Bundle = .main) async {
        let ids = Self.configuredProductIDs(bundle: bundle)
        guard !ids.isEmpty else {
            isPro = true
            return
        }
        if let loaded = try? await Product.products(for: ids) {
            products = loaded.sorted { $0.price > $1.price }
        }
        isPro = await hasActiveEntitlement(allowed: Set(ids))
    }

    func purchase(_ product: Product, bundle: Bundle = .main) async {
        guard !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        do {
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                if case .verified(let tx) = verification {
                    await tx.finish()
                    isPro = true
                    statusMessage = "FastMD Pro unlocked."
                }
            case .userCancelled:
                statusMessage = "Purchase cancelled."
            case .pending:
                statusMessage = "Purchase pending approval."
            @unknown default:
                break
            }
        } catch {
            statusMessage = error.localizedDescription
        }
        await refresh(bundle: bundle)
    }

    func restore(bundle: Bundle = .main) async {
        guard !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        try? await AppStore.sync()
        await refresh(bundle: bundle)
        statusMessage = isPro ? "Purchases restored." : "No active Pro purchase found."
    }

    private func startListener(allowed: Set<String>) {
        updatesTask = Task.detached(priority: .background) { [weak self] in
            for await verification in Transaction.updates {
                if case .verified(let tx) = verification, allowed.contains(tx.productID) {
                    await tx.finish()
                    await MainActor.run {
                        self?.isPro = tx.revocationDate == nil
                    }
                }
            }
        }
    }

    private func hasActiveEntitlement(allowed: Set<String>) async -> Bool {
        for await verification in Transaction.currentEntitlements {
            if case .verified(let tx) = verification,
               tx.revocationDate == nil,
               allowed.contains(tx.productID)
            {
                return true
            }
        }
        return false
    }
}
