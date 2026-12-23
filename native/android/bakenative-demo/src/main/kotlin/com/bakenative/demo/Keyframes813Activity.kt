package com.bakenative.demo

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.PixelCopy
import android.widget.FrameLayout
import android.widget.VideoView
import com.bakenative.BakeVideoView
import kotlin.math.roundToInt

/**
 * Where a video goes on after its view left the window and came back (#813), measured in its picture: the brightness
 * of the clip is its time. `one-key-frame.mp4` has a key frame only at 0 s, `many-key-frame.mp4` one in each second.
 */
class Keyframes813Activity : Activity() {
    private class Case(val clip: String, val paused: Boolean)

    private val main = Handler(Looper.getMainLooper())
    private val cases = ArrayDeque(
        listOf(Case("one", true), Case("one", false), Case("many", true), Case("many", false)),
    )
    private lateinit var stage: FrameLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(null)
        stage = FrameLayout(this)
        setContentView(stage)
        next()
    }

    private fun next() {
        stage.removeAllViews()
        val case = cases.removeFirstOrNull() ?: return done("DONE")
        val video = BakeVideoView(this)
        val size = FrameLayout.LayoutParams(640, 360)
        stage.addView(video, size)
        video.applyVideoPayload(
            """{"src":"asset://${case.clip}-key-frame.mp4","autoplay":true,"muted":true,"controls":false}""",
        )
        val player = (0 until video.childCount).map(video::getChildAt).filterIsInstance<VideoView>().single()
        waitFor("${case.clip} plays to $STOP_MS ms", { player.currentPosition >= STOP_MS }) {
            if (case.paused) player.pause()
            main.postDelayed({
                picture(player) { before ->
                    val place = player.currentPosition
                    stage.removeView(video)
                    main.postDelayed({
                        stage.addView(video, size)
                        comesBack(case, player, place, before ?: return@postDelayed done("SETUP: no picture before"))
                    }, AWAY_MS)
                }
            }, if (case.paused) SETTLE_MS else 0)
        }
    }

    private fun comesBack(case: Case, player: VideoView, place: Int, before: Int) {
        val from = SystemClock.uptimeMillis()
        firstPicture(player, from) { first, tookMs ->
            val name = "${case.clip} ${if (case.paused) "paused" else "playing"}"
            Log.i(TAG, "RESULT $name: before $place ms, picture $before ms; first picture after $tookMs ms: $first ms")
            main.postDelayed({
                picture(player) { settled ->
                    Log.i(TAG, "RESULT $name: $SETTLE_MS ms later: player ${player.currentPosition} ms, picture $settled ms")
                    next()
                }
            }, SETTLE_MS)
        }
    }

    private fun firstPicture(view: VideoView, from: Long, then: (Int, Long) -> Unit) {
        picture(view) { time ->
            val took = SystemClock.uptimeMillis() - from
            when {
                time != null -> then(time, took)
                took > LIMIT_MS -> done("SETUP: no picture after the return")
                else -> main.postDelayed({ firstPicture(view, from, then) }, 10)
            }
        }
    }

    /** The time that the picture on the surface shows, or null while the surface has none. */
    private fun picture(view: VideoView, then: (Int?) -> Unit) {
        if (!view.holder.surface.isValid) {
            main.post { then(null) }
            return
        }
        val bitmap = Bitmap.createBitmap(16, 16, Bitmap.Config.ARGB_8888)
        PixelCopy.request(view, bitmap, { result ->
            val seconds = Color.green(bitmap.getPixel(8, 8)) * 219f / 255f / BRIGHTNESS_PER_SECOND
            then(if (result == PixelCopy.SUCCESS) (seconds * 1000).roundToInt() else null)
        }, main)
    }

    private fun waitFor(what: String, ready: () -> Boolean, then: () -> Unit) {
        val end = SystemClock.uptimeMillis() + LIMIT_MS
        fun look() {
            when {
                ready() -> then()
                SystemClock.uptimeMillis() > end -> done("SETUP: never: $what")
                else -> main.postDelayed(::look, 10)
            }
        }
        look()
    }

    private fun done(word: String) {
        Log.i(TAG, word)
        main.removeCallbacksAndMessages(null)
    }

    private companion object {
        const val TAG = "Keyframes813"
        const val STOP_MS = 7500
        const val AWAY_MS = 1000L
        const val SETTLE_MS = 1000L
        const val LIMIT_MS = 20_000L
        const val BRIGHTNESS_PER_SECOND = 18f
    }
}
