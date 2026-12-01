import AppIntents
internal import Expo
internal import ExpoSmsInbox
import Foundation
import React
import UIKit

struct CaptureBankAlertIntent: AppIntent {
  static var title: LocalizedStringResource = "Capture bank alert"
  static var description = IntentDescription("Check a message on this device and save it for review if it looks like a transaction.")
  static var openAppWhenRun = false

  @Parameter(title: "Message")
  var message: String

  @Parameter(title: "Sender")
  var sender: String?

  @Parameter(title: "Received at")
  var receivedAt: Date?

  func perform() async throws -> some IntentResult {
    if try ShortcutSmsQueue.enqueue(body: message, sender: sender, receivedAt: receivedAt) != nil {
      await Self.processQueuedMessages()
    }
    return .result()
  }

  @MainActor
  private static func processQueuedMessages() async {
    guard let app = UIApplication.shared.delegate as? AppDelegate,
          let factory = app.reactNativeFactory else { return }
    let rootViewFactory = factory.rootViewFactory
    // Reuse the same runtime as SceneDelegate, including on a cold background launch.
    await ShortcutSmsImportRequest.run {
      rootViewFactory.initializeReactHost(
        launchOptions: nil,
        bundleConfiguration: factory.bundleConfiguration,
        devMenuConfiguration: factory.devMenuConfiguration ?? .default()
      )
    }
  }
}
