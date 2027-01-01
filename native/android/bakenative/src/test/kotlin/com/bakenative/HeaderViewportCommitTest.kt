package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toolbar
import com.bakenative.batch.HostNodeKind
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadows.ShadowViewGroup

/** What crossed JNI. `sizeInJs` is what `innerHeight` reads: the size of the last native commit. */
internal object NativeCalls {
    val log = mutableListOf<String>()
    var sizeInJs = 0f to 0f
    /** Height of the keyboard (dp) in each keyboard event. */
    val keyboard = mutableListOf<Double>()
    /** Height of the document (dp) once it is loaded; before that it has none. */
    var contentHeight = 0f
    var loaded = false
    /** The color of the page's root box, as the core knows it. */
    var pageBackground = 0
    /** What the host set on `globalThis` before the app starts. */
    val globals = mutableMapOf<String, Any?>()
    /** The manifest has one prefetch, and its URL holds the prop `user`. */
    var prefetchesUser = false
    /** Every call about the language, in order. */
    val language = mutableListOf<String>()
    /** The user's languages, as the core got them. */
    val textLanguages = mutableListOf<String>()
    val dark = mutableListOf<Boolean>()
    val fontScales = mutableListOf<Float>()
    /** The types of [nodeEvents] that came while another native call still ran. */
    val nestedNodeEvents = mutableListOf<String>()
    /** The handler of the page. */
    var onNodeEvent: ((node: Long, type: String, number: Double) -> Unit)? = null
    /** Type and payload of every event of a node, in order. */
    val nodeEvents = mutableListOf<Pair<String, Any?>>()
    /** Whether the root wraps its content, each time the host said so. */
    val wrapsContent = mutableListOf<Boolean>()
    /** The root and what the user does with it, for every trim that was asked for, in order. */
    val trims = mutableListOf<Pair<Long, Int>>()
    /** The roots whose document was given back, in order. */
    val freed = mutableListOf<Long>()
    /** The roots that were told of other fonts. */
    val fontsChanged = ArrayList<Long>()
    /** A function further out uses the document of this root. */
    var heldRoot = 0L
    var js: (() -> Unit)? = null
    /** Runs inside the next native commit, as what it flushes does. */
    var inNextCommit: (() -> Unit)? = null
    private var depth = 0

    fun reset() {
        log.clear()
        pageBackground = 0
        keyboard.clear()
        sizeInJs = 0f to 0f
        contentHeight = 0f
        loaded = false
        globals.clear()
        prefetchesUser = false
        language.clear()
        textLanguages.clear()
        dark.clear()
        fontScales.clear()
        nestedNodeEvents.clear()
        onNodeEvent = null
        nodeEvents.clear()
        wrapsContent.clear()
        trims.clear()
        freed.clear()
        fontsChanged.clear()
        heldRoot = 0L
        js = null
        inNextCommit = null
        depth = 0
    }

    fun nodeEvent(node: Long, type: String, number: Double, payload: Any?) {
        nodeEvents += type to payload
        if (depth > 0) nestedNodeEvents += type
        depth++
        try {
            onNodeEvent?.invoke(node, type, number)
        } finally {
            depth--
        }
    }

    fun take(): List<String> = log.toList().also { log.clear() }

    /** Rust holds the document for the whole call, so a second commit inside one is a bug. */
    fun enter(entry: String, body: () -> Unit = {}) {
        log.add(if (depth > 0) "nested $entry" else entry)
        depth++
        try {
            body()
        } finally {
            depth--
        }
    }
}

/** Stands in for the JNI library; every other external function returns 0, false or null. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
class ShadowNativeRoot : ShadowViewGroup() {
    @RealObject
    private lateinit var root: BakeNativeRootView

    /** No JavaScript runs in these tests, so the document is always freed at once. False takes the page out of the root. */
    @Implementation
    fun nativeDestroy(handle: Long): Boolean = NativeCalls.freed.add(handle)

    @Implementation
    fun nativeFontsChanged(handle: Long) { NativeCalls.fontsChanged += handle }

    @Implementation
    fun nativeTrimMemory(handle: Long, screen: Int): Boolean {
        NativeCalls.trims += handle to screen
        return handle != NativeCalls.heldRoot
    }

    @Implementation
    fun nativePageBackgroundArgb(handle: Long): Int = NativeCalls.pageBackground

    @Implementation
    fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int {
        NativeCalls.loaded = true
        NativeCalls.enter("load")
        return 0
    }

    @Implementation
    fun nativeStartHermesAndHydrate(handle: Long, hbc: ByteArray, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        NativeCalls.loaded = true
        NativeCalls.enter("start $wDp x $hDp")
        return null
    }

    @Implementation
    fun nativeCommit(handle: Long, wDp: Float, hDp: Float, dpr: Float): LongArray? {
        NativeCalls.sizeInJs = wDp to hDp
        if (NativeCalls.loaded) root.pageScrollView.pageHeightDp = NativeCalls.contentHeight
        NativeCalls.enter("commit $wDp x $hDp") {
            NativeCalls.inNextCommit.also { NativeCalls.inNextCommit = null }?.invoke()
        }
        return null
    }

    @Implementation
    fun nativeKeyboardFrame(
        handle: Long, height: Double, target: Double, pan: Double, inset: Double, progress: Double, duration: Double,
        phase: Int, visible: Boolean,
    ): Boolean {
        NativeCalls.keyboard.add(height)
        return false
    }

    @Implementation
    fun nativeSetWrapsContent(handle: Long, wraps: Boolean) {
        NativeCalls.wrapsContent += wraps
    }

    @Implementation
    fun nativeSetGlobal(handle: Long, name: String, value: Any?) {
        NativeCalls.globals[name] = value
    }

    @Implementation
    fun nativeResolveScreen(
        manifest: String?, screen: String?, group: String?, params: String?,
        hostLanguage: String?, savedLanguage: String?, systemLanguages: String?,
    ): Array<String?>? {
        NativeCalls.language += "resolve"
        return if (NativeCalls.prefetchesUser) arrayOf(null, "frame.baked", null, null, "en", "ltr", "en", null) else null
    }

    @Implementation
    fun nativeSavedLocaleKey(manifest: String?): String? {
        NativeCalls.language += "key"
        return null
    }

    @Implementation
    fun nativeSetLocale(
        handle: Long, tag: String?, rtl: Boolean, intl: String?, hostUnmatched: String?, hostProperty: String?, canSave: Boolean,
    ) {
        NativeCalls.language += "set $tag on $handle"
    }

    @Implementation
    fun nativeSetEnvironment(handle: Long, dark: Boolean, dpr: Float, rtl: Boolean, locale: String) {
        NativeCalls.textLanguages += locale
        NativeCalls.dark += dark
    }

    @Implementation
    fun nativeSetFontScale(handle: Long, fontScale: Float): Boolean {
        NativeCalls.fontScales += fontScale
        return false
    }

    @Implementation
    fun nativePrefetchInputKeys(manifest: String?, screen: String?): String? =
        if (NativeCalls.prefetchesUser) """{"props":["user"]}""" else null

    // Nothing listens on this loopback port, so the request fails at once.
    @Implementation
    fun nativeResolvePrefetches(
        manifest: String?, screen: String?, params: String?, props: String?, storage: String?, allowHttp: Boolean,
    ): String? = """[{"method":"GET","url":"http://127.0.0.1:9/${JSONObject(props!!).getString("user")}"}]"""

    @Implementation
    fun nativeEvalScript(handle: Long, code: String, url: String) = NativeCalls.enter("eval $code")

    @Implementation
    fun nativeSettlePromise(handle: Long, promiseId: Long, ok: Boolean, value: Any?) =
        NativeCalls.enter("settle $promiseId $ok $value")

    @Implementation
    fun nativeLoadStylesheet(handle: Long, css: String): Boolean {
        NativeCalls.enter("css $css")
        return true
    }

    // jni_events.rs drops an event without a node unless it is pointerover or closerequest.
    @Implementation
    fun nativeDispatchEvent(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Boolean {
        NativeCalls.nodeEvent(nodePtr, type, payload, extra)
        return false
    }

    @Implementation
    fun nativeDispatchEventFlags(handle: Long, nodePtr: Long, type: String, payload: Double, extra: Any?): Int {
        NativeCalls.nodeEvent(nodePtr, type, payload, extra)
        return 0
    }

    @Implementation
    fun nativeDispatchHostEvent(handle: Long, name: String, payload: Any?) {
        if (name == "test:js") {
            NativeCalls.enter("js") { NativeCalls.js?.invoke() }
        } else {
            NativeCalls.enter("$name ${NativeCalls.sizeInJs.first} x ${NativeCalls.sizeInJs.second}")
        }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class HeaderViewportCommitTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val toolbar = Toolbar(activity).apply { title = "Host" }
    private val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
    private lateinit var root: BakeNativeRootView

    /** The root is offset below a 56dp host Toolbar and smaller than the window. */
    private fun mount(inHostBar: Boolean) {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.hostToolbar = toolbar
        root.headerInHostBar = inHostBar
        root.nativeHandle = 1L
        root.hermesStarted = true
        column.addView(toolbar, LinearLayout.LayoutParams(720, 112))
        column.addView(root, LinearLayout.LayoutParams(720, 0, 1f))
        activity.setContentView(FrameLayout(activity).apply { addView(column, FrameLayout.LayoutParams(720, 1112)) })
        layoutPass()
        settle()
        NativeCalls.take()
    }

    private fun layoutPass() {
        column.measure(
            View.MeasureSpec.makeMeasureSpec(720, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1112, View.MeasureSpec.EXACTLY),
        )
        column.layout(40, 160, 760, 1272)
    }

    private fun settle() {
        shadowOf(activity.mainLooper).idle()
        layoutPass()
        shadowOf(activity.mainLooper).idle()
    }

    private fun payload(transparent: Boolean = false, hidden: Boolean = false, title: String = "Inbox") =
        """{"title":"$title","largeTitle":false,"transparent":$transparent,"hidden":$hidden}"""

    /** JS runs inside a JNI call and commits a batch, as React does on a tap. */
    private fun js(block: () -> Unit) {
        NativeCalls.js = block
        root.host.onDispatchHostEvent("test:js", null)
    }

    private fun mountHeader(json: String) = js {
        root.host.batchRegistry.commit {
            root.host.batchRegistry.createView(2L, HostNodeKind.Custom, CUSTOM_TYPE_HEADER)
            root.host.batchRegistry.insertChild(1L, 2L, 0)
            setHeader(json)
        }
    }

    private fun setHeader(json: String) =
        root.host.setCustomPayload(root.host.batchRegistry.lookup(2L)!!, CUSTOM_TYPE_HEADER, json)

    private fun updateHeader(json: String) = js { root.host.batchRegistry.commit { setHeader(json) } }

    private fun assertOneChange(size: String) =
        assertEquals(listOf("js", "commit $size", "resize $size"), NativeCalls.take())

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    @Test
    fun headerInTheHostToolbarPublishesTheNewSizeOnceAfterTheRootIsLaidOutAgain() {
        mount(inHostBar = true)
        assertEquals(360f to 500f, root.viewportDpForTest)
        mountHeader(payload())
        settle()
        assertEquals("Inbox", toolbar.title)
        assertEquals(listOf("js"), NativeCalls.take())

        for (json in listOf(payload(transparent = true), payload(hidden = true))) {
            updateHeader(json)
            assertEquals(View.GONE, toolbar.visibility)
            settle()
            assertOneChange("360.0 x 556.0")

            updateHeader(payload())
            assertEquals(View.VISIBLE, toolbar.visibility)
            settle()
            assertOneChange("360.0 x 500.0")
        }
    }

    @Test
    fun headerInThePagePublishesTheNewSizeOnceAfterTheBatch() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        assertOneChange("360.0 x 444.0")

        for (json in listOf(payload(transparent = true), payload(hidden = true))) {
            updateHeader(json)
            settle()
            assertOneChange("360.0 x 500.0")
            updateHeader(payload())
            settle()
            assertOneChange("360.0 x 444.0")
        }
    }

    @Test
    fun headerChangeThatKeepsTheSizePublishesNothing() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        NativeCalls.take()
        updateHeader(payload(title = "Mail"))
        settle()
        assertEquals(listOf("js"), NativeCalls.take())

        // Transparent and back in one JS turn: the size never settled on anything new.
        js {
            root.host.batchRegistry.commit { setHeader(payload(transparent = true)) }
            root.host.batchRegistry.commit { setHeader(payload()) }
        }
        settle()
        assertEquals(listOf("js"), NativeCalls.take())
    }

    @Test
    fun removingTheHeaderInABatchRestoresTheFullSizeOnce() {
        mount(inHostBar = false)
        mountHeader(payload())
        settle()
        NativeCalls.take()
        js {
            root.host.batchRegistry.commit {
                root.host.batchRegistry.removeChild(1L, 2L)
                root.host.batchRegistry.releaseView(2L)
            }
        }
        settle()
        assertOneChange("360.0 x 500.0")
    }

    @Test
    fun aNotificationRequestedWhileJsRunsIsKeptUntilItReturns() {
        mount(inHostBar = false)
        js {
            root.syncViewportForSize(root.width, root.height)
            root.notifyJsViewportChange()
        }
        // The size did not change, but the request to notify is not dropped.
        assertEquals(listOf("js", "resize 360.0 x 500.0"), NativeCalls.take())
        settle()
        assertTrue(NativeCalls.take().isEmpty())
    }

    @Test
    fun aSafeAreaChangeCommitsAndNotifiesOnce() {
        mount(inHostBar = false)
        fun bars(bottom: Int) = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 48, 0, bottom))
            .build()
        root.dispatchApplyWindowInsets(bars(96))
        settle()
        val calls = NativeCalls.take()
        assertEquals(calls.toString(), 1, calls.count { it.startsWith("commit") })
        assertEquals(calls.toString(), 1, calls.count { it.startsWith("resize") })
        root.dispatchApplyWindowInsets(bars(96))
        settle()
        assertTrue(NativeCalls.take().isEmpty())
    }
}
