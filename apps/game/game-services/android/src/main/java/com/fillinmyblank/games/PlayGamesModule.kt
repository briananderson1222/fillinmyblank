package com.fillinmyblank.games

import com.google.android.gms.games.PlayGames
import com.google.android.gms.games.PlayGamesSdk
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PlayGamesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FimbGameServices")

    AsyncFunction("proof") { promise: Promise ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      PlayGamesSdk.initialize(activity.applicationContext)
      val client = PlayGames.getGamesSignInClient(activity)
      val server = activity.getString(R.string.fimb_games_client_id)
      fun fail() = promise.reject("ERR_PLAY_GAMES", "Couldn’t verify Play Games.", null)
      client.isAuthenticated().continueWithTask { status ->
        if (status.isSuccessful && status.result.isAuthenticated) status else client.signIn()
      }.addOnCompleteListener { auth ->
        if (!auth.isSuccessful || !auth.result.isAuthenticated || activity.isDestroyed) {
          fail()
        } else {
          client.requestServerSideAccess(server, false).addOnCompleteListener { result ->
            if (!result.isSuccessful || result.result.isNullOrBlank()) fail()
            else promise.resolve(mapOf("provider" to "playGames", "code" to result.result))
          }
        }
      }
    }.runOnQueue(Queues.MAIN)
  }
}
