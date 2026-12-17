@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.storereview

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import com.google.android.play.core.review.model.ReviewErrorCode
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * StoreReview.kt's members as JS calls them (`invokeAsync`), with Play In-App Review replaced by a
 * fake (`Play`) and the main thread by a direct call: a JVM test has neither Play nor a Looper.
 */
class StoreReviewTest {
    private val flow = Any()

    /** Answers like ReviewManager: `request` / `launch` are the results it gives, in order of calls. */
    class FakePlay(var request: Result<Any>, var launch: Result<Unit> = Result.success(Unit)) : StoreReviewModule.Play {
        val calls = mutableListOf<String>()
        var launchedOver: Activity? = null
        var launchedFlow: Any? = null
        override fun requestFlow(done: (Result<Any>) -> Unit) { calls += "requestFlow"; done(request) }
        override fun launchFlow(activity: Activity, flow: Any, done: (Result<Unit>) -> Unit) {
            calls += "launchFlow"; launchedOver = activity; launchedFlow = flow; done(launch)
        }
    }

    private val activity = Activity()
    private fun module(play: StoreReviewModule.Play, context: Context? = activity) = StoreReviewModule(context, play) { it.run() }
    private fun code(block: () -> Unit) = assertThrows(BakeNativeModuleError::class.java, block).code

    @Test fun requestReviewLaunchesTheFlowItGotOverTheActivity() {
        val play = FakePlay(Result.success(flow))
        val m = module(play)
        assertEquals(true, m.invokeAsync("isAvailable"))
        m.invokeAsync("requestReview")
        assertEquals(listOf("requestFlow", "requestFlow", "launchFlow"), play.calls)
        assertSame(activity, play.launchedOver)
        assertSame(flow, play.launchedFlow)
    }

    @Test fun noPlayStoreIsUnavailable() {
        val play = FakePlay(Result.failure(StoreReviewModule.PlayError(ReviewErrorCode.PLAY_STORE_NOT_FOUND, "Play Store app is not installed.")))
        val m = module(play)
        assertEquals(false, m.invokeAsync("isAvailable"))
        assertEquals("E_UNAVAILABLE", code { m.invokeAsync("requestReview") })
        assertEquals(listOf("requestFlow", "requestFlow"), play.calls)
    }

    @Test fun otherPlayFailuresAreFailed() {
        val play = FakePlay(Result.failure(StoreReviewModule.PlayError(ReviewErrorCode.INTERNAL_ERROR, "Internal error")))
        val m = module(play)
        assertEquals(false, m.invokeAsync("isAvailable"))
        val e = assertThrows(BakeNativeModuleError::class.java) { m.invokeAsync("requestReview") }
        assertEquals("E_FAILED", e.code)
        assertTrue(e.message, e.message!!.contains("error ${ReviewErrorCode.INTERNAL_ERROR}"))
        // A launch that fails after a flow was given.
        play.request = Result.success(flow)
        play.launch = Result.failure(StoreReviewModule.PlayError(null, "launch failed"))
        assertEquals("E_FAILED", code { m.invokeAsync("requestReview") })
    }

    @Test fun noActivityOrContextIsUnavailable() {
        val play = FakePlay(Result.success(flow))
        assertEquals("E_UNAVAILABLE", code { module(play, context = null).invokeAsync("requestReview") })
        assertEquals(emptyList<String>(), play.calls)
        // Without a context there is no Play to ask either.
        val bare = StoreReviewModule(null, null) { it.run() }
        assertEquals(false, bare.invokeAsync("isAvailable"))
        assertEquals("E_UNAVAILABLE", code { bare.invokeAsync("requestReview") })
    }

    @Test fun playErrorCodes() {
        assertEquals(-1, ReviewErrorCode.PLAY_STORE_NOT_FOUND)
        assertEquals("E_UNAVAILABLE", StoreReviewModule.errorFor(StoreReviewModule.PlayError(-1, "x")).code)
        assertEquals("E_FAILED", StoreReviewModule.errorFor(StoreReviewModule.PlayError(ReviewErrorCode.INVALID_REQUEST, "x")).code)
        assertEquals("E_FAILED", StoreReviewModule.errorFor(IllegalStateException("x")).code)
    }

    @Test fun contextWrapperUnwrapsActivityAndNullBaseFailsClosed() {
        val play = FakePlay(Result.success(flow))
        val wrapped = object : ContextWrapper(null) {
            override fun getBaseContext(): Context = activity
        }
        module(play, context = wrapped).invokeAsync("requestReview")
        assertSame(activity, play.launchedOver)

        // A ContextWrapper whose baseContext is null must fail closed with E_UNAVAILABLE (never NPE).
        val nullBase = ContextWrapper(null)
        assertEquals("E_UNAVAILABLE", code { module(play, context = nullBase).invokeAsync("requestReview") })
    }

    @Test fun synchronousPlayExceptionAndDoubleSettlementHandledCleanly() {
        val throwing = object : StoreReviewModule.Play {
            override fun requestFlow(done: (Result<Any>) -> Unit) {
                throw SecurityException("Play services binder denied")
            }
            override fun launchFlow(activity: Activity, flow: Any, done: (Result<Unit>) -> Unit) {}
        }
        val mThrowing = module(throwing)
        assertEquals(false, mThrowing.invokeAsync("isAvailable"))
        assertEquals("E_FAILED", code { mThrowing.invokeAsync("requestReview") })

        val doubleSettling = object : StoreReviewModule.Play {
            override fun requestFlow(done: (Result<Any>) -> Unit) {
                done(Result.success(flow))
                done(Result.failure(IllegalStateException("duplicate")))
            }
            override fun launchFlow(activity: Activity, flow: Any, done: (Result<Unit>) -> Unit) {
                done(Result.success(Unit))
                done(Result.failure(IllegalStateException("duplicate")))
            }
        }
        module(doubleSettling).invokeAsync("requestReview")
    }

    @Test fun badArgumentsAndUnknownMembersFailClosed() {
        val m = module(FakePlay(Result.success(flow)))
        assertEquals("E_ARGUMENT", code { m.invokeAsync("isAvailable", "extra") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("requestReview", 1) })
        assertEquals("E_NATIVE", code { m.invoke("isAvailable") })
        assertEquals("E_NATIVE", code { m.invoke("requestReview") })
        assertEquals("E_UNKNOWN_FUNCTION", code { m.invokeAsync("noSuchMember") })
    }
}
