import ExpoModulesCore
import Foundation

public final class ExpoShortcutSmsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ExpoShortcutSms")
    Events("onImportRequested")

    OnStartObserving("onImportRequested") {
      Task { @MainActor [weak self] in
        if let self { ShortcutSmsImportRequest.observe(self) }
      }
    }

    OnStopObserving("onImportRequested") {
      Task { @MainActor [weak self] in
        if let self { ShortcutSmsImportRequest.stopObserving(self) }
      }
    }

    AsyncFunction("getPending") { () throws -> [[String: Any]] in
      try ShortcutSmsQueue.pending().map { record in
        ["id": record.id, "address": record.address, "body": record.body, "date": record.date]
      }
    }

    AsyncFunction("acknowledge") { (id: String) throws in
      try ShortcutSmsQueue.acknowledge(id: id)
    }

    AsyncFunction("getStatus") { () throws -> [String: Any] in
      [
        "firstReceivedAt": try ShortcutSmsQueue.firstReceivedAt() as Any? ?? NSNull(),
        "captureEnabled": try ShortcutSmsQueue.isCaptureEnabled(),
      ]
    }

    AsyncFunction("setCaptureEnabled") { (enabled: Bool) throws in
      try ShortcutSmsQueue.setCaptureEnabled(enabled)
    }

    AsyncFunction("finishImportRequest") { (id: String) -> Void in
      Task { @MainActor in ShortcutSmsImportRequest.finish(id) }
    }

    AsyncFunction("stageReset") { () throws in
      try ShortcutSmsQueue.stageReset()
    }

    AsyncFunction("hasStagedReset") { () throws -> Bool in
      try ShortcutSmsQueue.hasStagedReset()
    }

    AsyncFunction("finishReset") { (committed: Bool) throws in
      try ShortcutSmsQueue.finishReset(committed: committed)
    }

    AsyncFunction("purgeRetired") { () throws in
      try ShortcutSmsQueue.purgeRetired()
    }
  }
}

@MainActor
public enum ShortcutSmsImportRequest {
  private static var pending: [String: CheckedContinuation<Void, Never>] = [:]
  private static weak var observer: ExpoShortcutSmsModule?

  public static func run(_ start: () -> Void) async {
    let id = UUID().uuidString
    // The durable queue is retried when the app opens if JS cannot finish in time.
    let timeout = Task {
      do {
        try await Task.sleep(for: .seconds(10))
        finish(id)
      } catch {}
    }
    defer { timeout.cancel() }

    await withTaskCancellationHandler {
      await withCheckedContinuation { continuation in
        guard !Task.isCancelled else {
          continuation.resume()
          return
        }
        pending[id] = continuation
        start()
        observer?.sendEvent("onImportRequested", ["requestId": id])
      }
    } onCancel: {
      Task { @MainActor in finish(id) }
    }
  }

  static func finish(_ id: String) {
    pending.removeValue(forKey: id)?.resume()
  }

  static func observe(_ module: ExpoShortcutSmsModule) {
    observer = module
    for id in pending.keys {
      module.sendEvent("onImportRequested", ["requestId": id])
    }
  }

  static func stopObserving(_ module: ExpoShortcutSmsModule) {
    if observer === module { observer = nil }
  }
}
