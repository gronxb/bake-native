// Audio on Android: platform MediaPlayer and MediaRecorder. Spec: Audio.native.ts next to this
// file. Copied into the app by `bake add audio` (registry/modules/audio); the app owns it.
//
// Add `<uses-permission android:name="android.permission.RECORD_AUDIO" />` for recording.
package bakenative.app.audio

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import com.bakenative.BakeFileAddress
import com.bakenative.generated.AudioPlayOptions
import com.bakenative.generated.AudioRecordingResult
import com.bakenative.generated.AudioSpec
import com.bakenative.generated.AudioStatus
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.BakeNativeSubscription
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.thread

/** `native.Audio`. `context`: the view's context. */
class AudioModule(
    context: Context?,
    private val playerFactory: PlayerFactory = platformPlayerFactory(
        requireNotNull(context) { "AudioModule requires a Context" }.let { it.applicationContext ?: it },
    ),
    private val recorderFactory: RecorderFactory = platformRecorderFactory(
        requireNotNull(context) { "AudioModule requires a Context" }.let { it.applicationContext ?: it },
    ),
    private val cacheDirProvider: () -> File = {
        (requireNotNull(context) { "AudioModule requires a Context" }.let { it.applicationContext ?: it }).cacheDir
    },
) : AudioSpec() {
    interface PlayerHandle {
        val isPlaying: Boolean
        val currentPositionMs: Int
        val durationMs: Int
        fun start()
        fun pause()
        fun seekTo(ms: Int)
        fun setVolume(volume: Float)
        fun release()
    }

    fun interface PlayerFactory {
        fun create(uri: String, volume: Float, isLooping: Boolean): PlayerHandle
    }

    interface RecorderHandle {
        fun stop()
        fun release()
    }

    fun interface RecorderFactory {
        fun create(output: File): RecorderHandle
    }

    private val lock = Any()
    private val scheduler = Executors.newSingleThreadScheduledExecutor()

    private var player: PlayerHandle? = null
    private var isLoaded = false
    private var isLooping = false
    private var volume = 1.0f

    /** Held only to read and write the fields below, never while a recorder works. */
    private val recordingLock = Any()
    private var recorder: RecorderHandle? = null
    private var recordingFile: File? = null
    private var recordingStartMs: Long = 0L

    /** How often a screen with this module closed. */
    private var closes = 0

    override suspend fun load(uri: String, options: AudioPlayOptions?): AudioStatus {
        val trimmed = uri.trim()
        if (trimmed.isEmpty()) {
            throw BakeNativeModuleError("E_ARGUMENT", "Audio.load: uri must not be empty")
        }
        // Before the trim: the reader refuses a space at the end instead of reading another file.
        val source = if (!BakeFileAddress.isAddress(uri)) trimmed else try {
            BakeFileAddress.path(uri)
        } catch (e: IllegalArgumentException) {
            throw BakeNativeModuleError("E_ARGUMENT", "Audio.load: ${e.message}: \"$uri\"")
        }
        val requestedVolume = options?.volume
        if (requestedVolume != null && (!requestedVolume.isFinite() || requestedVolume < 0.0 || requestedVolume > 1.0)) {
            throw BakeNativeModuleError("E_ARGUMENT", "Audio.load: volume must be finite and in [0, 1]")
        }
        val vol = (requestedVolume ?: synchronized(lock) { volume.toDouble() }).toFloat()
        val loop = options?.isLooping ?: false

        val mp = try {
            playerFactory.create(source, vol, loop)
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: Exception) {
            throw BakeNativeModuleError("E_FAILED", "Audio.load failed: ${e.message ?: e}")
        }

        synchronized(lock) {
            player?.release()
            player = mp
            isLoaded = true
            isLooping = loop
            volume = vol
        }
        return currentStatus()
    }

    override suspend fun unload() {
        synchronized(lock) {
            player?.release()
            player = null
            isLoaded = false
            isLooping = false
        }
    }

    override suspend fun play() {
        synchronized(lock) {
            val mp = player ?: throw BakeNativeModuleError("E_FAILED", "Audio.play: no audio source is loaded")
            mp.start()
        }
    }

    override suspend fun pause() {
        synchronized(lock) {
            player?.let { if (it.isPlaying) it.pause() }
        }
    }

    override suspend fun stop() {
        synchronized(lock) {
            player?.let {
                if (it.isPlaying) it.pause()
                it.seekTo(0)
            }
        }
    }

    override suspend fun seek(seconds: Double) {
        if (!seconds.isFinite() || seconds < 0.0) {
            throw BakeNativeModuleError("E_ARGUMENT", "Audio.seek: seconds must be finite and >= 0")
        }
        synchronized(lock) {
            val mp = player ?: throw BakeNativeModuleError("E_FAILED", "Audio.seek: no audio source is loaded")
            mp.seekTo((seconds * 1000.0).toInt())
        }
    }

    override suspend fun setVolume(volume: Double) {
        if (!volume.isFinite() || volume < 0.0 || volume > 1.0) {
            throw BakeNativeModuleError("E_ARGUMENT", "Audio.setVolume: volume must be finite and in [0, 1]")
        }
        val next = volume.toFloat()
        synchronized(lock) {
            this.volume = next
            player?.setVolume(next)
        }
    }

    override suspend fun getStatus(): AudioStatus = currentStatus()

    override suspend fun startRecording() {
        val began = synchronized(recordingLock) { closes }
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(CLOSING_LIMIT_SECONDS)
        // One screen at a time opens the microphone, and only once a closing one has let go of it.
        if (!opening.tryLock(CLOSING_LIMIT_SECONDS, TimeUnit.SECONDS)) throw microphoneBusy()
        try {
            for (done in closing) {
                if (!done.await(deadline - System.nanoTime(), TimeUnit.NANOSECONDS)) throw microphoneBusy()
            }
            openRecorder(began)
        } finally {
            opening.unlock()
        }
    }

    private fun microphoneBusy() = BakeNativeModuleError(
        "E_FAILED",
        "Audio.startRecording: another screen has not let go of the microphone yet",
    )

    /** [began]: `closes` when JavaScript asked. */
    private fun openRecorder(began: Int) {
        // The random name makes it a new file, so deleting it can never take another one.
        val output = File(cacheDirProvider(), "bakenative-recording-${UUID.randomUUID()}.m4a")
        val rec = try {
            recorderFactory.create(output)
        } catch (e: BakeNativeModuleError) {
            throw e
        } catch (e: SecurityException) {
            throw BakeNativeModuleError("E_PERMISSION", "Audio.startRecording: microphone permission denied")
        } catch (e: Exception) {
            throw BakeNativeModuleError("E_FAILED", "Audio.startRecording failed: ${e.message ?: e}")
        }

        val previous = synchronized(recordingLock) {
            if (closes != began) return@synchronized rec
            recorder.also {
                recorder = rec
                recordingFile = output
                recordingStartMs = System.currentTimeMillis()
            }
        }
        if (previous === rec) {
            discard(rec, output)
            throw BakeNativeModuleError("E_FAILED", "Audio.startRecording: the screen closed before recording started")
        }
        previous?.release()
    }

    override suspend fun stopRecording(): AudioRecordingResult {
        val (rec, file, startedMs) = takeRecording()
        if (rec == null || file == null) {
            throw BakeNativeModuleError("E_FAILED", "Audio.stopRecording: no active recording")
        }
        val durationSec = ((System.currentTimeMillis() - startedMs).coerceAtLeast(0L)) / 1000.0
        try {
            rec.stop()
        } catch (_: RuntimeException) {
        } finally {
            rec.release()
        }
        return AudioRecordingResult(
            uri = BakeFileAddress.addressOrPath(file.absolutePath),
            durationSeconds = durationSec,
        )
    }

    /** The screen closed: frees the microphone and deletes the recording that nobody can receive. */
    override fun releaseResources() {
        val (rec, file) = synchronized(recordingLock) {
            closes++
            takeRecording()
        }
        if (rec == null || file == null) return
        // A recorder can take a while to stop, and this is the main thread.
        val done = CountDownLatch(1)
        closing += done
        thread(name = "bakenative-audio-release", isDaemon = true) {
            discard(rec, file)
            closing -= done
            done.countDown()
        }
    }

    private fun discard(rec: RecorderHandle, file: File) {
        try {
            rec.stop()
        } catch (_: RuntimeException) {
        }
        try {
            rec.release()
        } catch (_: RuntimeException) {
        }
        file.delete()
    }

    private fun takeRecording(): Triple<RecorderHandle?, File?, Long> = synchronized(recordingLock) {
        Triple(recorder, recordingFile, recordingStartMs).also {
            recorder = null
            recordingFile = null
            recordingStartMs = 0L
        }
    }

    override fun onStatusUpdate(emit: (AudioStatus) -> Unit): BakeNativeSubscription {
        val future = scheduler.scheduleAtFixedRate(
            { emit(currentStatus()) },
            0L,
            250L,
            TimeUnit.MILLISECONDS,
        )
        return BakeNativeSubscription {
            future.cancel(false)
        }
    }

    private fun currentStatus(): AudioStatus = synchronized(lock) {
        val mp = player
        if (mp == null || !isLoaded) {
            AudioStatus(
                isLoaded = false,
                isPlaying = false,
                positionSeconds = 0.0,
                durationSeconds = 0.0,
                volume = volume.toDouble(),
                isLooping = isLooping,
            )
        } else {
            val pos = try { mp.currentPositionMs / 1000.0 } catch (_: IllegalStateException) { 0.0 }
            val dur = try { mp.durationMs.coerceAtLeast(0) / 1000.0 } catch (_: IllegalStateException) { 0.0 }
            val playing = try { mp.isPlaying } catch (_: IllegalStateException) { false }
            AudioStatus(
                isLoaded = true,
                isPlaying = playing,
                positionSeconds = pos,
                durationSeconds = dur,
                volume = volume.toDouble(),
                isLooping = isLooping,
            )
        }
    }

    companion object {
        /** The microphone is one for the whole app, so these are too. */
        private val opening = ReentrantLock()
        private val closing: MutableSet<CountDownLatch> = ConcurrentHashMap.newKeySet()
        private const val CLOSING_LIMIT_SECONDS = 3L

        private fun platformPlayerFactory(appContext: Context): PlayerFactory = PlayerFactory { uri, vol, loop ->
            val mp = MediaPlayer()
            try {
                mp.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .build()
                )
                if (uri.startsWith("content://")) {
                    mp.setDataSource(appContext, Uri.parse(uri))
                } else {
                    mp.setDataSource(uri)
                }
                mp.isLooping = loop
                mp.setVolume(vol, vol)
                mp.prepare()
            } catch (e: Exception) {
                mp.release()
                throw BakeNativeModuleError("E_FAILED", "Audio.load failed: ${e.message ?: e}")
            }
            object : PlayerHandle {
                override val isPlaying: Boolean get() = mp.isPlaying
                override val currentPositionMs: Int get() = mp.currentPosition
                override val durationMs: Int get() = mp.duration
                override fun start() = mp.start()
                override fun pause() = mp.pause()
                override fun seekTo(ms: Int) = mp.seekTo(ms)
                override fun setVolume(volume: Float) = mp.setVolume(volume, volume)
                override fun release() = mp.release()
            }
        }

        private fun platformRecorderFactory(appContext: Context): RecorderFactory = RecorderFactory { output ->
            val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(appContext)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            try {
                rec.setAudioSource(MediaRecorder.AudioSource.MIC)
                rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                rec.setAudioEncodingBitRate(128_000)
                rec.setAudioSamplingRate(44_100)
                rec.setOutputFile(output.absolutePath)
                rec.prepare()
                rec.start()
            } catch (e: SecurityException) {
                rec.release()
                throw BakeNativeModuleError("E_PERMISSION", "Audio.startRecording: microphone permission denied")
            } catch (e: Exception) {
                rec.release()
                throw BakeNativeModuleError("E_FAILED", "Audio.startRecording failed: ${e.message ?: e}")
            }
            object : RecorderHandle {
                override fun stop() = rec.stop()
                override fun release() = rec.release()
            }
        }
    }
}
