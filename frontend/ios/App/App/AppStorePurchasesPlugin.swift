import Foundation
import Capacitor
import StoreKit

// App Store subscriptions (StoreKit 2) for the plan screen and Account page:
// frontend/lib/mobile/appStorePurchases.ts. The app never decides on its own
// that someone has paid: every purchase comes back as Apple's signed record
// (the transaction's JWS), which the server checks and saves
// (backend/functions/src/routes/appleSubscription.ts).
//
// Records that arrive outside a purchase tap (a code redeemed in Apple's
// code box, a purchase approved later by a parent, a renewal while the app is
// open) are sent to the page as "transactionUpdated" events.
@objc(AppStorePurchasesPlugin)
public class AppStorePurchasesPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "AppStorePurchasesPlugin"
  public let jsName = "AppStorePurchases"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "currentEntitlements", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "presentCodeRedemption", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "manageSubscriptions", returnType: CAPPluginReturnPromise),
  ]

  private var updatesTask: Task<Void, Never>?

  override public func load() {
    updatesTask = Task.detached { [weak self] in
      for await result in Transaction.updates {
        guard case .verified(let transaction) = result else { continue }
        await transaction.finish()
        self?.notifyListeners("transactionUpdated", data: ["transaction": result.jwsRepresentation])
      }
    }
  }

  deinit {
    updatesTask?.cancel()
  }

  // MARK: - Products

  private static func periodJSON(_ period: Product.SubscriptionPeriod) -> JSObject {
    let unit: String
    switch period.unit {
    case .day: unit = "day"
    case .week: unit = "week"
    case .month: unit = "month"
    case .year: unit = "year"
    @unknown default: unit = "month"
    }
    return ["unit": unit, "value": period.value]
  }

  @objc func getProducts(_ call: CAPPluginCall) {
    let ids = call.getArray("productIds", String.self) ?? []
    Task {
      do {
        let products = try await Product.products(for: ids)
        var list: [JSObject] = []
        for product in products {
          var item: JSObject = [
            "id": product.id,
            "displayName": product.displayName,
            "displayPrice": product.displayPrice,
          ]
          if let subscription = product.subscription {
            item["period"] = Self.periodJSON(subscription.subscriptionPeriod)
            item["isEligibleForIntroOffer"] = await subscription.isEligibleForIntroOffer
            if let intro = subscription.introductoryOffer {
              let mode: String
              switch intro.paymentMode {
              case .freeTrial: mode = "freeTrial"
              case .payAsYouGo: mode = "payAsYouGo"
              case .payUpFront: mode = "payUpFront"
              default: mode = "other"
              }
              item["introOffer"] = [
                "paymentMode": mode,
                "displayPrice": intro.displayPrice,
                "period": Self.periodJSON(intro.period),
              ] as JSObject
            }
          }
          list.append(item)
        }
        call.resolve(["products": list])
      } catch {
        call.reject("Couldn't load App Store plans: \(error.localizedDescription)")
      }
    }
  }

  // MARK: - Purchase

  @objc func purchase(_ call: CAPPluginCall) {
    guard let productId = call.getString("productId") else {
      call.reject("productId is required")
      return
    }
    let accountToken = call.getString("accountToken").flatMap { UUID(uuidString: $0) }
    Task {
      do {
        guard let product = try await Product.products(for: [productId]).first else {
          call.reject("That plan isn't available in the App Store right now.")
          return
        }
        var options: Set<Product.PurchaseOption> = []
        if let accountToken = accountToken {
          options.insert(.appAccountToken(accountToken))
        }
        let result = try await product.purchase(options: options)
        switch result {
        case .success(let verification):
          guard case .verified(let transaction) = verification else {
            call.reject("The App Store couldn't confirm this purchase.")
            return
          }
          // Finished now: the subscription stays in currentEntitlements, so
          // a failed upload to our server is picked up by the next sync.
          await transaction.finish()
          call.resolve(["status": "purchased", "transaction": verification.jwsRepresentation])
        case .pending:
          // Waiting on Ask to Buy or a bank check; it arrives later as a
          // transactionUpdated event.
          call.resolve(["status": "pending"])
        case .userCancelled:
          call.resolve(["status": "cancelled"])
        @unknown default:
          call.resolve(["status": "cancelled"])
        }
      } catch {
        call.reject(error.localizedDescription)
      }
    }
  }

  // MARK: - Entitlements and restore

  private static func entitlementRecords() async -> [String] {
    var records: [String] = []
    for await result in Transaction.currentEntitlements {
      if case .verified(let transaction) = result, transaction.productType == .autoRenewable {
        records.append(result.jwsRepresentation)
      }
    }
    return records
  }

  @objc func currentEntitlements(_ call: CAPPluginCall) {
    Task {
      call.resolve(["transactions": await Self.entitlementRecords()])
    }
  }

  @objc func restore(_ call: CAPPluginCall) {
    Task {
      do {
        // Asks Apple for this Apple ID's purchases; may ask them to sign in.
        try await AppStore.sync()
      } catch {
        // Cancelled sign-in: still return what this phone already knows.
      }
      call.resolve(["transactions": await Self.entitlementRecords()])
    }
  }

  // MARK: - Apple's own screens

  private func currentScene() -> UIWindowScene? {
    return bridge?.viewController?.view.window?.windowScene
      ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
  }

  @objc func presentCodeRedemption(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      if #available(iOS 16.0, *), let scene = self.currentScene() {
        Task { @MainActor in
          do {
            try await AppStore.presentOfferCodeRedeemSheet(in: scene)
            call.resolve()
          } catch {
            call.reject(error.localizedDescription)
          }
        }
      } else {
        SKPaymentQueue.default().presentCodeRedemptionSheet()
        call.resolve()
      }
    }
  }

  @objc func manageSubscriptions(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      guard let scene = self.currentScene() else {
        call.reject("Couldn't open subscription settings.")
        return
      }
      Task { @MainActor in
        do {
          try await AppStore.showManageSubscriptions(in: scene)
          call.resolve()
        } catch {
          call.reject(error.localizedDescription)
        }
      }
    }
  }
}
