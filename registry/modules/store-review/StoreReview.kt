// StoreReview on Android: Google Play In-App Review (com.google.android.play:review, declared in
// StoreReview.native.json). Spec: StoreReview.native.ts next to this file. Copied into the app by
// `bake add store-review` (registry/modules/store-review); the app owns it.
//
// - isAvailable(): asks Play for a review flow (ReviewManager.requestReviewFlow). True when Play
//   gives one, false when it does not: no Play Store on the device (most emulator images without
//   Google Play, devices without Google services), or Play refused the request.
// - requestReview(): requests a flow and launches it over the view's Activity (launchReviewFlow).
//   Resolves when the flow completes. As with StoreKit, Play decides whether the card appears: it
//   applies a quota, and an app that was not installed from Play (a debug or sideloaded build)
//   completes the flow without a card. Rejects with E_UNAVAILABLE when there is no Play Store or no
//   Activity, and with E_FAILED when Play fails the request otherwise.
package bakenative.app.storereview

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import com.google.android.play.core.review.ReviewException
import com.google.android.play.core.review.ReviewInfo
import com.google.android.play.core.review.ReviewManager
import com.google.android.play.core.review.ReviewManagerFactory
import com.google.android.play.core.review.model.ReviewErrorCode
import com.bakenative.generated.StoreReviewSpec
import com.bakenative.modules.BakeNativeModuleError
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

/**
 * `native.StoreReview`. `context`: the view's context (an Activity, or a wrapper of one). `play` and
 * `post` replace Play and the main thread in tests.
 */
class StoreReviewModule(
    private val context: Context?,
    play: Play? = null,
    private val post: (Runnable) -> Unit = { main.post(it) },
) : StoreReviewSpec() {

    /** A Play request that failed: `code` is a ReviewErrorCode, or null when Play gave none. */
    class PlayError(val code: Int?, message: String) : Exception(message)

    /** The two ReviewManager calls, on the main thread; `done` gets the result once. */
    interface Play {
        /** A review flow (an opaque ReviewInfo), or PlayError. */
        fun requestFlow(done: (Result<Any>) -> Unit)
        /** Launches `flow` over `activity`; succeeds when the flow completes, shown or not. */
        fun launchFlow(activity: Activity, flow: Any, done: (Result<Unit>) -> Unit)
    }

    /** Play In-App Review's ReviewManager. */
    class PlayReview(private val manager: ReviewManager) : Play {
        override fun requestFlow(done: (Result<Any>) -> Unit) {
            manager.requestReviewFlow().addOnCompleteListener { task ->
                if (task.isSuccessful) done(Result.success(task.result))
                else done(Result.failure(playError(task.exception)))
            }
        }

        override fun launchFlow(activity: Activity, flow: Any, done: (Result<Unit>) -> Unit) {
            manager.launchReviewFlow(activity, flow as ReviewInfo).addOnCompleteListener { task ->
                if (task.isSuccessful) done(Result.success(Unit))
                else done(Result.failure(playError(task.exception)))
            }
        }

        private fun playError(e: Exception?): PlayError =
            PlayError((e as? ReviewException)?.errorCode, e?.message ?: "Play In-App Review failed")
    }

    private val play: Play? = play ?: context?.let { PlayReview(ReviewManagerFactory.create(it.applicationContext ?: it)) }

    override suspend fun isAvailable(): Boolean {
        val play = play ?: return false
        return try {
            onMain<Any> { play.requestFlow(it) }.isSuccess
        } catch (_: BakeNativeModuleError) {
            false
        }
    }

    override suspend fun requestReview() {
        val play = play ?: throw unavailable("Play In-App Review needs the app's context")
        val activity = context?.activity() ?: throw unavailable("no Activity is in front to show the rating card over")
        val flow = onMain<Any> { play.requestFlow(it) }.getOrElse { throw errorFor(it) }
        onMain<Unit> { play.launchFlow(activity, flow, it) }.getOrElse { throw errorFor(it) }
    }

    /** Runs `call` on the main thread and waits for its one result. */
    private suspend fun <T> onMain(call: ((Result<T>) -> Unit) -> Unit): Result<T> = suspendCoroutine { cont ->
        var settled = false
        post(Runnable {
            try {
                call { r -> if (!settled) { settled = true; cont.resume(r) } }
            } catch (e: RuntimeException) {
                if (!settled) { settled = true; cont.resumeWithException(BakeNativeModuleError("E_FAILED", e.message ?: "Play In-App Review failed")) }
            }
        })
    }

    companion object {
        private val main by lazy { Handler(Looper.getMainLooper()) }

        private fun unavailable(why: String) = BakeNativeModuleError("E_UNAVAILABLE", "StoreReview: $why")

        /** The error requestReview rejects with for a failed Play request. */
        fun errorFor(e: Throwable): BakeNativeModuleError {
            val code = (e as? PlayError)?.code
            return if (code == ReviewErrorCode.PLAY_STORE_NOT_FOUND) unavailable("the Play Store is not installed on this device")
            else BakeNativeModuleError("E_FAILED", "StoreReview: Play In-App Review failed${code?.let { " (error $it)" } ?: ""}: ${e.message}")
        }

        private tailrec fun Context.activity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> {
                val base = baseContext
                if (base == null || base === this) null else base.activity()
            }
            else -> null
        }
    }
}
