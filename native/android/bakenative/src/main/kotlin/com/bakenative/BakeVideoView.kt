package com.bakenative

import android.content.Context
import android.graphics.Color
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.MediaController
import android.widget.VideoView
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Native video player (`VIEW_KIND_VIDEO`) backed by Android `VideoView` with optional poster & controls.
 */
class BakeVideoView(context: Context) : FrameLayout(context), BakeFramedView {
    private val boxBackground = BakeBoxDrawable()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) =
        boxBackground.applyBorderWidths(top, right, bottom, left)

    private val videoView = VideoView(context)
    private val posterView = BakeImageView(context)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    private var currentSrc = ""
    private var muted = false
    private var volume = 1f
    private var loop = false
    private var autoplay = false
    private var pendingPlay = false
    private var isPrepared = false
    private var isEnded = false
    private var lastDurationSec = 0.0
    private var lastVideoWidth = 0
    private var lastVideoHeight = 0
    private var mediaPlayer: MediaPlayer? = null
    private var onMediaEventListener: ((type: String, detail: Map<String, Any?>) -> Unit)? = null
    internal var onNaturalSize: ((wDp: Float, hDp: Float) -> Unit)? = null
    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null

    private var timeUpdateRunning = false
    private val timeUpdateRunnable = object : Runnable {
        override fun run() {
            if (!timeUpdateRunning) return
            if (isPrepared && runCatching { videoView.isPlaying }.getOrDefault(false)) {
                emitMediaEvent("timeupdate")
                mainHandler.postDelayed(this, 250L)
            } else {
                timeUpdateRunning = false
            }
        }
    }

    init {
        setBackgroundColor(Color.BLACK)
        addView(videoView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT, Gravity.CENTER))
        addView(posterView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        posterView.visibility = GONE
        videoView.setOnPreparedListener { mp ->
            mediaPlayer = mp
            isPrepared = true
            isEnded = false
            mp.isLooping = loop
            applyEffectiveVolume()
            lastDurationSec = if (mp.duration > 0) mp.duration / 1000.0 else 0.0
            lastVideoWidth = mp.videoWidth
            lastVideoHeight = mp.videoHeight
            if (lastVideoWidth > 0 && lastVideoHeight > 0) {
                onNaturalSize?.invoke(lastVideoWidth.toFloat(), lastVideoHeight.toFloat())
            }
            posterView.visibility = GONE
            emitMediaEvent("loadedmetadata")
            if (autoplay || pendingPlay) {
                pendingPlay = false
                play()
            }
        }
        videoView.setOnCompletionListener {
            if (!loop) {
                isEnded = true
                stopTimeUpdates()
                emitMediaEvent("timeupdate")
                emitMediaEvent("pause")
                emitMediaEvent("ended")
            }
        }
        videoView.setOnErrorListener { _, what, extra ->
            isPrepared = false
            stopTimeUpdates()
            emitMediaEvent("error", "MediaPlayer error ($what, $extra)")
            true
        }
    }

    internal fun setMediaEventHandler(listener: ((type: String, detail: Map<String, Any?>) -> Unit)?) {
        onMediaEventListener = listener
    }

    private fun applyEffectiveVolume() {
        val vol = BakeVideoLogic.resolveEffectiveVolume(muted, volume)
        runCatching { mediaPlayer?.setVolume(vol, vol) }
    }

    private fun startTimeUpdates() {
        if (!timeUpdateRunning) {
            timeUpdateRunning = true
            mainHandler.removeCallbacks(timeUpdateRunnable)
            mainHandler.postDelayed(timeUpdateRunnable, 250L)
        }
    }

    private fun stopTimeUpdates() {
        timeUpdateRunning = false
        mainHandler.removeCallbacks(timeUpdateRunnable)
    }

    private fun emitMediaEvent(type: String, errorMsg: String? = null) {
        val listener = onMediaEventListener ?: return
        val curMs = if (isPrepared) runCatching { videoView.currentPosition }.getOrDefault(0) else 0
        val durMs = if (isPrepared) runCatching { videoView.duration }.getOrDefault(-1) else -1
        val isPlaying = runCatching { videoView.isPlaying }.getOrDefault(false)
        val detail = BakeVideoLogic.buildMediaEventDetail(
            type = type,
            currentPositionMs = curMs,
            durationMs = durMs,
            lastDurationSec = lastDurationSec,
            isPrepared = isPrepared,
            isPlaying = isPlaying,
            isEnded = isEnded,
            videoWidth = lastVideoWidth,
            videoHeight = lastVideoHeight,
            errorMsg = errorMsg,
        )
        listener(type, detail)
    }

    internal fun play() {
        isEnded = false
        if (isPrepared) {
            posterView.visibility = GONE
            videoView.start()
            startTimeUpdates()
            emitMediaEvent("play")
        } else {
            pendingPlay = true
            runCatching { videoView.start() }
            emitMediaEvent("play")
        }
    }

    internal fun pause() {
        pendingPlay = false
        if (runCatching { videoView.isPlaying }.getOrDefault(false)) {
            videoView.pause()
        }
        stopTimeUpdates()
        emitMediaEvent("pause")
    }

    internal fun seek(seconds: Double) {
        if (!seconds.isFinite()) return
        val ms = (seconds.coerceAtLeast(0.0) * 1000.0).roundToInt()
        isEnded = false
        runCatching { videoView.seekTo(ms) }
        emitMediaEvent("timeupdate")
    }

    internal fun setMuted(isMuted: Boolean) {
        muted = isMuted
        applyEffectiveVolume()
    }

    internal fun setVolume(vol: Float) {
        if (!vol.isFinite()) return
        volume = vol.coerceIn(0f, 1f)
        applyEffectiveVolume()
    }

    internal fun setLoop(isLoop: Boolean) {
        loop = isLoop
        runCatching { mediaPlayer?.isLooping = loop }
    }

    fun applyVideoPayload(json: String) {
        val payload = BakeVideoLogic.parseVideoPayload(json) ?: return
        muted = payload.muted
        loop = payload.loop
        autoplay = payload.autoplay
        if (payload.hasVolume) {
            volume = payload.volume
        }

        mediaPlayer?.let { mp ->
            mp.isLooping = loop
            applyEffectiveVolume()
        }

        if (payload.controls) {
            val mc = MediaController(context)
            mc.setAnchorView(videoView)
            videoView.setMediaController(mc)
        } else {
            videoView.setMediaController(null)
        }

        if (payload.poster.isNotEmpty()) {
            posterView.bundleAssetPrefix = bundleAssetPrefix
            posterView.bundleDir = bundleDir
            posterView.applySource(payload.poster, 0)
            posterView.visibility = VISIBLE
        } else {
            posterView.visibility = GONE
        }

        val src = payload.src
        if (src != currentSrc) {
            currentSrc = src
            isPrepared = false
            isEnded = false
            stopTimeUpdates()
            if (src.isEmpty()) {
                videoView.stopPlayback()
            } else {
                val uri = resolveVideoUri(src)
                if (uri != null) {
                    videoView.setVideoURI(uri)
                    if (autoplay) {
                        pendingPlay = true
                        videoView.start()
                    }
                } else {
                    emitMediaEvent("error", BakeFileAddress.refusal(src) ?: "Unable to resolve video source: $src")
                }
            }
        }
    }

    private fun resolveVideoUri(src: String): Uri? {
        return try {
            if (BakeFileAddress.isAddress(src)) {
                Uri.fromFile(File(BakeFileAddress.path(src)))
            } else if (BakeVideoLogic.isDirectVideoUri(src)) {
                Uri.parse(src)
            } else {
                val rel = src.removePrefix("asset://").trimStart('/')
                val dir = bundleDir
                if (dir != null) {
                    val f1 = File(dir, "assets/$rel")
                    if (f1.isFile) return Uri.fromFile(f1)
                    val f2 = File(dir, rel)
                    if (f2.isFile) return Uri.fromFile(f2)
                }
                for (assetPath in BakeVideoLogic.videoAssetCandidates(rel, bundleAssetPrefix)) {
                    try {
                        context.assets.open(assetPath).use { input ->
                            val outFile = File(context.cacheDir, "bake_vid_${assetPath.hashCode()}_${rel.substringAfterLast('/')}")
                            if (!outFile.isFile || outFile.length() == 0L) {
                                FileOutputStream(outFile).use { output -> input.copyTo(output) }
                            }
                            return Uri.fromFile(outFile)
                        }
                    } catch (_: Throwable) {
                    }
                }
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == (r - l) && height == (b - t)) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(max(0, r - l), MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(max(0, b - t), MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        applyBoxBackground(boxBackground, bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle)
        if (alpha != opacity) alpha = opacity
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        stopTimeUpdates()
        isPrepared = false
        videoView.stopPlayback()
        mediaPlayer = null
    }
}
