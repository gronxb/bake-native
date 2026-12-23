package com.bakenative

import android.media.MediaPlayer
import android.net.Uri
import android.widget.VideoView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowSurfaceView
import org.robolectric.shadows.ShadowVideoView

/**
 * The platform's video view with a player that lives as long as its surface, as in AOSP: without a surface the position
 * and the wish to play are gone, and a new surface opens the video from its start. The surface goes before the parent
 * view hears that it left the window. Robolectric's own keeps everything.
 *
 * On a device it goes even earlier, in `SurfaceView.onWindowVisibilityChanged`: code that reads the position in
 * `onDetachedFromWindow` of the video view passes here and is too late there.
 */
@Implements(VideoView::class)
class SurfaceVideoView : ShadowVideoView() {
    private var opened = false
    private var source: Uri? = null
    private var playing = false
    private var wantsToPlay = false
    private var position = 0
    private var seekWhenOpened = 0

    fun surfaceCreated() {
        if (source == null) return
        opened = true
        getOnPreparedListener().onPrepared(MINUTE_LONG)
        if (seekWhenOpened != 0) seekTo(seekWhenOpened)
        if (wantsToPlay) start()
    }

    /** The view releases its player first, then the others who listen to the surface hear of it. */
    fun surfaceDestroyed() {
        releasePlayer()
        val holder = (realView as VideoView).holder
        (holder as ShadowSurfaceView.FakeSurfaceHolder).callbacks.toList().forEach { it.surfaceDestroyed(holder) }
    }

    private fun releasePlayer() {
        opened = false
        playing = false
        wantsToPlay = false
        position = 0
    }

    fun playedTo(ms: Int) {
        assertTrue("SETUP: not playing", playing)
        position = ms
    }

    fun playedToTheEnd() {
        playedTo(60_000)
        playing = false
        wantsToPlay = false
        onCompletionListener.onCompletion(MINUTE_LONG)
    }

    fun fails() {
        releasePlayer()
        getOnErrorListener().onError(MINUTE_LONG, MediaPlayer.MEDIA_ERROR_UNKNOWN, 0)
    }

    fun state() = "${if (playing) "playing" else "paused"} at $position"

    @Implementation
    fun onDetachedFromWindow() {
        surfaceDestroyed()
        Shadow.directlyOn<Any?, VideoView>(realView as VideoView, VideoView::class.java, "onDetachedFromWindow")
    }

    @Implementation
    override fun setVideoURI(uri: Uri?) {
        source = uri
        seekWhenOpened = 0
        releasePlayer()
    }

    @Implementation
    override fun start() {
        wantsToPlay = true
        playing = opened
    }

    @Implementation
    override fun pause() {
        wantsToPlay = false
        playing = false
    }

    @Implementation
    override fun stopPlayback() = releasePlayer()

    @Implementation
    override fun seekTo(msec: Int) {
        if (opened) position = msec
        seekWhenOpened = if (opened) 0 else msec
    }

    @Implementation
    override fun isPlaying(): Boolean = playing

    @Implementation
    override fun getCurrentPosition(): Int = position

    private companion object {
        val MINUTE_LONG = object : MediaPlayer() {
            override fun getDuration() = 60_000
            override fun getVideoWidth() = 0
            override fun getVideoHeight() = 0
            override fun setLooping(looping: Boolean) = Unit
            override fun setVolume(left: Float, right: Float) = Unit
        }
    }
}

/** A `<video>` goes on where it was when its screen or the app comes back. */
@Config(shadows = [SurfaceVideoView::class])
class VideoAcrossScreensTest : StackTestBase() {
    private val events = ArrayList<String>()

    /** The `<video>` as the last event told the page. */
    private var told: Map<String, Any?> = emptyMap()

    // Made in the test, after the base has set the clock.
    private val screen by lazy { Screen().show() }
    private val video by lazy {
        BakeVideoView(stage.activity).also {
            it.setMediaEventHandler { type, detail ->
                events.add(type)
                told = detail
            }
            (screen.views.getValue("bn-screen-0") as BakeView).addView(it)
        }
    }
    private val platformView by lazy {
        (0 until video.childCount).map { video.getChildAt(it) }.filterIsInstance<VideoView>().single()
    }
    private val player by lazy { Shadow.extract<SurfaceVideoView>(platformView) }

    private fun load(src: String = "one", autoplay: Boolean = false) = video.applyVideoPayload(
        """{"src":"https://example.com/$src.mp4","autoplay":$autoplay,"controls":false}""",
    )

    private fun surface() {
        player.surfaceCreated()
        frames(100)
    }

    private fun playTo12Seconds(autoplay: Boolean = false) {
        load(autoplay = autoplay)
        surface()
        if (!autoplay) video.play()
        player.playedTo(12_000)
    }

    private fun pauseAt12Seconds(autoplay: Boolean = false) {
        playTo12Seconds(autoplay)
        video.pause()
        assertEquals("SETUP", "paused at 12000", player.state())
    }

    /** Another screen covers the video, and Back uncovers it. The new surface comes with [surface]. */
    private fun coverAndReturn(meanwhile: () -> Unit = {}) {
        val pages = screen.popped.size
        screen.push("a")
        assertTrue("SETUP: the video is still in the window", !video.isAttachedToWindow)
        meanwhile()
        back()
        assertEquals("SETUP: popped", pages + 1, screen.popped.size)
        assertTrue("SETUP: the video is not back", video.isAttachedToWindow)
    }

    /** The surface goes, but the view stays in its window. */
    private fun leaveTheAppAndReturn(meanwhile: () -> Unit = {}) {
        player.surfaceDestroyed()
        frames(100)
        meanwhile()
        surface()
    }

    private fun assertTold(type: String, at: Double, paused: Boolean) {
        assertEquals("event", type, events.last())
        val expected = mapOf("currentTime" to at, "duration" to 60.0, "paused" to paused, "ended" to false)
        assertEquals("the page reads after $type", expected, told.filterKeys { it in expected })
    }

    private fun assertState(expected: String) = assertEquals(expected, player.state())

    @Test
    fun aPlayingVideoGoesOnAfterACoveringScreen() {
        playTo12Seconds()
        coverAndReturn()
        surface()
        assertState("playing at 12000")
    }

    @Test
    fun aPausedVideoStaysAfterACoveringScreen() {
        pauseAt12Seconds()
        coverAndReturn()
        surface()
        assertState("paused at 12000")
    }

    /** The place is the last one that the page heard of, so it can be one `timeupdate` old. */
    @Test
    fun aPlayingVideoGoesOnAfterTheBackground() {
        playTo12Seconds()
        frames(300)
        player.playedTo(12_200)
        leaveTheAppAndReturn()
        val (state, at) = player.state().split(" at ")
        assertEquals("playing", state)
        assertTrue("at $at", at.toInt() in 11_950..12_200)
    }

    @Test
    fun aPausedVideoStaysAfterTheBackground() {
        pauseAt12Seconds()
        leaveTheAppAndReturn()
        assertState("paused at 12000")
    }

    /** `autoplay` starts each source once. It does not undo the pause of the user. */
    @Test
    fun autoplayDoesNotUndoAPause() {
        pauseAt12Seconds(autoplay = true)
        coverAndReturn()
        surface()
        assertState("paused at 12000")
    }

    @Test
    fun thePageHearsNothingOfTheReturn() {
        playTo12Seconds()
        events.clear()
        coverAndReturn()
        surface()
        assertState("playing at 12000")
        assertEquals("events", emptyList<String>(), events.filter { it != "timeupdate" })
    }

    @Test
    fun aVideoThatHadEndedStaysAtItsEnd() {
        load()
        surface()
        video.play()
        player.playedToTheEnd()
        assertEquals("SETUP: ended", 1, events.count { it == "ended" })
        coverAndReturn()
        surface()
        assertState("paused at 60000")
        assertEquals("ended", true, told["ended"])
        // pause() makes the view tell its state again.
        video.pause()
        assertEquals("ended after pause()", true, told["ended"])
        assertEquals("events named ended", 1, events.count { it == "ended" })
        video.play()
        assertState("playing at 0")
        assertEquals("ended after play()", false, told["ended"])
    }

    @Test
    fun aPauseWhileHiddenCounts() {
        playTo12Seconds()
        coverAndReturn(meanwhile = { video.pause() })
        surface()
        assertState("paused at 12000")
    }

    @Test
    fun aPlayWhileHiddenCounts() {
        pauseAt12Seconds()
        coverAndReturn(meanwhile = { video.play() })
        surface()
        assertState("playing at 12000")
    }

    @Test
    fun aSeekWhileHiddenCounts() {
        playTo12Seconds()
        coverAndReturn(meanwhile = { video.seek(30.0) })
        surface()
        assertState("playing at 30000")
    }

    /** A page often pauses its video when it hears that it is hidden. By then the player is gone. */
    @Test
    fun aPauseInTheBackgroundCounts() {
        playTo12Seconds()
        frames(300)
        leaveTheAppAndReturn(meanwhile = {
            video.pause()
            assertTold("pause", at = 12.0, paused = true)
        })
        assertState("paused at 12000")
    }

    @Test
    fun aSeekInTheBackgroundCounts() {
        playTo12Seconds()
        frames(300)
        leaveTheAppAndReturn(meanwhile = {
            video.seek(30.0)
            assertTold("timeupdate", at = 30.0, paused = false)
        })
        assertState("playing at 30000")
    }

    @Test
    fun anErrorWhilePlayingPausesTheVideo() {
        playTo12Seconds()
        frames(300)
        player.fails()
        assertTold("error", at = 12.0, paused = true)
        coverAndReturn()
        surface()
        assertState("paused at 12000")
    }

    /** The file cannot be opened again, for example because the network is gone. */
    @Test
    fun anErrorOnTheReturnPausesTheVideo() {
        playTo12Seconds()
        coverAndReturn()
        player.fails()
        assertTold("error", at = 12.0, paused = true)
    }

    /** The controls of `MediaController` call the platform's view, not ours. */
    @Test
    fun aPauseWithTheControlsCounts() {
        playTo12Seconds(autoplay = true)
        platformView.pause()
        leaveTheAppAndReturn()
        assertState("paused at 12000")
    }

    /** Guard: nothing runs on for a video that JavaScript removed while it was covered. */
    @Test
    fun aVideoThatIsRemovedWhileHiddenIsSilent() {
        playTo12Seconds()
        screen.push("a")
        (video.parent as BakeView).removeView(video)
        events.clear()
        back()
        frames(1000)
        assertEquals("events", emptyList<String>(), events)
        assertState("paused at 0")
    }

    /** It is covered again before the file is ready. */
    @Test
    fun thePlaceIsKeptUntilTheFileIsReady() {
        playTo12Seconds()
        coverAndReturn()
        coverAndReturn()
        surface()
        assertState("playing at 12000")
    }

    /** Guard: the place belongs to the old source. */
    @Test
    fun aNewSourceStartsAtItsBeginning() {
        playTo12Seconds()
        coverAndReturn(meanwhile = { load("two") })
        surface()
        assertState("paused at 0")
    }

    /** Guard: the first start, also when the file is not ready before the video is covered. */
    @Test
    fun autoplayStartsASourceThatWasNeverReady() {
        load(autoplay = true)
        coverAndReturn()
        surface()
        assertState("playing at 0")
    }
}
