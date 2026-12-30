import ExpoModulesCore
import GameKit

public final class GameCenterModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FimbGameServices")

    AsyncFunction("proof") { (promise: Promise) in
      let player = GKLocalPlayer.local
      func fail() {
        promise.reject("ERR_GAME_CENTER", "Couldn’t verify Game Center.")
      }
      func sign() {
        guard player.isAuthenticated, player.scopedIDsArePersistent() else { return fail() }
        let id = player.teamPlayerID
        player.fetchItems(forIdentityVerificationSignature: { _, signature, salt, timestamp, error in
          DispatchQueue.main.async {
            guard error == nil, let signature, let salt,
                  GKLocalPlayer.local.isAuthenticated, GKLocalPlayer.local.teamPlayerID == id else { return fail() }
            promise.resolve([
              "provider": "gameCenter",
              "teamPlayerID": id,
              "timestamp": Double(timestamp),
              "signature": signature.base64EncodedString(),
              "salt": salt.base64EncodedString()
            ] as [String: Any])
          }
        })
      }
      if player.isAuthenticated {
        sign()
        return
      }
      // GameKit may call the handler first with a login controller, then with
      // the result. Later account changes must never initiate another proof.
      player.authenticateHandler = { [weak self] controller, error in
        if let controller, let presenter = self?.appContext?.utilities?.currentViewController() {
          presenter.present(controller, animated: true)
          return
        }
        player.authenticateHandler = nil
        guard error == nil, player.isAuthenticated else { return fail() }
        sign()
      }
    }.runOnQueue(.main)
  }
}
