package com.bakenative

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.ComposeView
import com.bakenative.batch.AndroidBatchRegistry
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements

/** Stands in for the JNI library. Loading the bundle creates the views of its first screen. */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
open class ShadowRootWithFirstScreen : ShadowRootWithModal() {
    @Implementation
    fun nativeLoadBaked(handle: Long, baked: ByteArray, hbc: ByteArray?): Int {
        createViews?.invoke()
        return 0
    }

    companion object {
        var createViews: (() -> Unit)? = null
    }
}

/** Compose content with a height of its own, and what it had each time it was drawn. */
internal class ComposeWidget(context: Context) : FrameLayout(context) {
    val contentHeight = mutableStateOf(40)
    var placedHeight = 0
    val drawn = mutableListOf<String>()
    val compose = ComposeView(context)

    init {
        ComposeBox.show(
            compose,
            Modifier.layout { measurable, constraints ->
                val own = contentHeight.value
                val box = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
                layout(constraints.maxWidth, constraints.maxHeight) {
                    placedHeight = own
                    box.place(0, 0)
                }
            },
        )
        addView(compose, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun state() = "${compose.width} x ${compose.height}, content $placedHeight"

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        drawn += state()
    }
}

/**
 * Compose throws when it is measured before it is in a window, and when its window has no lifecycle owner.
 * The first test shows that Compose works in this setup, so a failure of another test is ours.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithFirstScreen::class],
    instrumentedPackages = ["com.bakenative"],
)
class ComposeChildTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private var controller: ActivityController<out Activity> =
        Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private val activity: Activity get() = controller.get()
    private lateinit var root: BakeNativeRootView
    private lateinit var widget: ComposeWidget

    private fun createRoot(createViews: (AndroidBatchRegistry, Int) -> Unit = ::createChild) {
        val typeId = BakeNativeCustomViewRegistry.typeIdFor(NAME)
        BakeNativeCustomViewRegistry.register(object : NativeView<ComposeWidget> {
            override fun definition() = ViewDefinition<ComposeWidget> {
                Name(NAME)
                View { context -> ComposeWidget(context).also { widget = it } }
            }
        })
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.holdHydration = true
        root.nativeHandle = 1L
        ShadowRootWithFirstScreen.createViews = {
            val views = root.host.batchRegistry
            views.commit { createViews(views, typeId) }
        }
    }

    private fun createChild(views: AndroidBatchRegistry, typeId: Int) {
        views.createView(BOX, HostNodeKind.View, 0)
        views.createView(CHILD, HostNodeKind.Custom, typeId)
        views.insertChild(1L, BOX, 0)
        views.insertChild(BOX, CHILD, 0)
        views.setFrame(BOX, 0f, 0f, 200f, 100f)
        views.setFrame(CHILD, 0f, 0f, 200f, 100f)
    }

    private fun load() = root.loadBundle(ByteArray(1), ByteArray(1), 210f, 130f)

    /** The root is smaller than the window and not at its top. */
    private fun attach() {
        val slot = FrameLayout(activity)
        slot.addView(root, FrameLayout.LayoutParams(420, 260).apply { topMargin = 60 })
        activity.setContentView(slot)
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))

    private fun assertDrawn(expected: String) {
        rest()
        widget.draw(Canvas(Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)))
        assertTrue("the child was drawn", widget.drawn.isNotEmpty())
        assertEquals("every drawn frame", listOf(expected), widget.drawn.distinct())
    }

    @After
    fun tearDown() {
        ShadowRootWithFirstScreen.createViews = null
        ShadowRootWithModal.reset()
        BakeNativeCustomViewRegistry.unregister(NAME)
        BakeNativeCustomViewRegistry.unregister(FACTORY)
        if (::root.isInitialized) {
            root.dismissModalDialog(clearNativeViewport = false)
            root.nativeHandle = 0L
            root.destroy()
        }
        controller.pause().stop().destroy()
    }

    @Test
    fun aRootThatIsAttachedBeforeItLoadsDrawsItsChild() {
        createRoot()
        attach()
        rest()
        load()
        assertDrawn("400 x 200, content 40")
    }

    @Test
    fun aRootThatLoadsBeforeItIsAttachedDrawsItsChild() {
        createRoot()
        load()
        attach()
        assertDrawn("400 x 200, content 40")
    }

    private fun createList(views: AndroidBatchRegistry, rowType: Int) {
        views.createView(BOX, HostNodeKind.List, 0)
        views.createView(CHILD, HostNodeKind.Custom, rowType)
        views.insertChild(1L, BOX, 0)
        views.insertChild(BOX, CHILD, 0)
        root.host.setListConfig(views.lookup(BOX)!!, 1, 100f, false)
        views.setFrame(BOX, 0f, 0f, 200f, 100f)
        views.setFrame(CHILD, 0f, 0f, 200f, 100f)
    }

    @Test
    fun aListThatLoadsBeforeItIsAttachedDrawsItsRow() {
        createRoot(::createList)
        load()
        attach()
        assertDrawn("400 x 200, content 40")
    }

    @Test
    fun aRowOfAFactoryIsDrawnWhenTheListLoadsBeforeItIsAttached() {
        BakeNativeCustomViewRegistry.register(FACTORY) { context -> ComposeWidget(context).also { widget = it } }
        createRoot { views, _ -> createList(views, BakeNativeCustomViewRegistry.typeIdFor(FACTORY)) }
        load()
        attach()
        assertDrawn("400 x 200, content 40")
    }

    /** The view is in the window first, and gets its frame after that. */
    @Test
    fun aViewOfAFactoryInAnAttachedRootIsDrawn() {
        BakeNativeCustomViewRegistry.register(FACTORY) { context -> ComposeWidget(context).also { widget = it } }
        createRoot { views, _ -> createChild(views, BakeNativeCustomViewRegistry.typeIdFor(FACTORY)) }
        attach()
        rest()
        load()
        assertDrawn("400 x 200, content 40")
    }

    @Test
    fun aScreenWithoutALifecycleOwnerNamesTheCause() {
        controller.pause().stop().destroy()
        controller = Robolectric.buildActivity(Activity::class.java).setup()
        createRoot()
        load()
        val error = assertThrows(IllegalStateException::class.java) {
            attach()
            rest()
        }
        for (part in listOf(NAME, "Jetpack Compose", "no lifecycle owner", "ComponentActivity")) {
            assertTrue("the error says $part: ${error.message}", error.message.orEmpty().contains(part))
        }
    }

    @Test
    fun aChildThatMovesIntoAModalWindowIsDrawnThere() {
        createRoot()
        attach()
        rest()
        load()
        rest()
        widget.drawn.clear()
        ShadowRootWithModal.show(root, root.host.batchRegistry.lookup(BOX)!!)
        assertDrawn("400 x 200, content 40")
        assertTrue("the modal has a window of its own", widget.rootView !== activity.window.decorView)
    }

    @Test
    fun aChildThatGrowsAtRestDrawsItsNewContent() {
        createRoot()
        attach()
        rest()
        load()
        rest()
        for (height in listOf(80, 120)) {
            widget.contentHeight.value = height
            // Compose sends this itself, by a message that Robolectric drops when it drops the messages
            // of an earlier test. No later one follows then.
            Snapshot.sendApplyNotifications()
            rest()
            widget.drawn.clear()
            assertDrawn("400 x 200, content $height")
        }
    }

    private companion object {
        const val NAME = "ComposeWidget"
        const val FACTORY = "ComposeFactory"
        const val BOX = 2L
        const val CHILD = 3L
    }
}
