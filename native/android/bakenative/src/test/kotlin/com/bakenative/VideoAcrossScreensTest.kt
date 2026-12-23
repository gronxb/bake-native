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
import org.robolectric.shadows.ShadowVideoView

/**
 * The platform's video view with a player that lives as long as its surface, as in AOSP: without a surface the position
 * and the wish to play are gone, and a new surface opens the video from its start. The surface goes before the parent
 * view hears that it left the window. Robolectric's own keeps everything.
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

    fun surfaceDestroyed() {
        opened = false
        playing = false
        wantsToPlay = false
        position = 0
    }

    fun playedTo(ms: Int) {
        assertTrue("SETUP: not playing", playing)
        position = ms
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
        surfaceDestroyed()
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
    override fun stopPlayback() = surfaceDestroyed()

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

/** A `<video>` goes on where it was when its screen comes back (#739). */
@Config(shadows = [SurfaceVideoView::class])
class VideoAcrossScreensTest : StackTestBase() {
    // Made in the test, after the base has set the clock.
    private val screen by lazy { Screen().show() }
    private val video by lazy {
        BakeVideoView(stage.activity).also { (screen.views.getValue("bn-screen-0") as BakeView).addView(it) }
    }
    private val player by lazy {
        val inner = (0 until video.childCount).map { video.getChildAt(it) }.filterIsInstance<VideoView>().single()
        Shadow.extract<SurfaceVideoView>(inner)
    }

    private fun open(src: String = "one", autoplay: Boolean = false) {
        video.applyVideoPayload("""{"src":"https://example.com/$src.mp4","autoplay":$autoplay,"controls":false}""")
        player.surfaceCreated()
        frames(100)
    }

    private fun coverAndReturn(meanwhile: () -> Unit = {}) {
        screen.push("a")
        assertTrue("SETUP: the video is still in the window", !video.isAttachedToWindow)
        meanwhile()
        back()
        assertTrue("SETUP: the video is not back", video.isAttachedToWindow)
        player.surfaceCreated()
        frames(100)
    }

    @Test
    fun aPlayingVideoGoesOnWhereItWasAfterAPushedScreen() {
        open()
        video.play()
        player.playedTo(12_000)
        coverAndReturn()
        assertEquals("playing at 12000", player.state())
    }

    @Test
    fun aPausedVideoStaysWhereItWasAfterAPushedScreen() {
        open()
        video.play()
        player.playedTo(12_000)
        video.pause()
        assertEquals("SETUP", "paused at 12000", player.state())
        coverAndReturn()
        assertEquals("paused at 12000", player.state())
    }

    /** `autoplay` starts a video once. It does not undo the pause of the user. */
    @Test
    fun aVideoThatTheUserPausedDoesNotStartAgainByItself() {
        open(autoplay = true)
        player.playedTo(12_000)
        video.pause()
        coverAndReturn()
        assertEquals("paused at 12000", player.state())
    }

    /** The surface goes, but the view stays in its window. Whether the video plays on then is not decided here. */
    @Test
    fun aVideoKeepsItsPlaceWhileTheAppIsInTheBackground() {
        open()
        video.play()
        player.playedTo(12_000)
        player.surfaceDestroyed()
        player.surfaceCreated()
        assertEquals(12_000, player.state().substringAfter("at ").toInt())
    }

    /** The guard: the place belongs to the old video. */
    @Test
    fun aNewVideoStartsAtItsBeginning() {
        open()
        video.play()
        player.playedTo(12_000)
        coverAndReturn(meanwhile = { video.applyVideoPayload("""{"src":"https://example.com/two.mp4","controls":false}""") })
        assertEquals("paused at 0", player.state())
    }
}
