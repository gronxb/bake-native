package com.bakenative

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.ComposeView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Compose needs the lifecycle owner of this activity. */
class ComposeTestActivity : ComponentActivity()

/** A Compose view as high as its content, up to the height of the box. */
private class GrowingCompose(context: Context, height: Int) : FrameLayout(context) {
    val contentHeight = mutableStateOf(height)
    val compose = ComposeView(context)
    var requests = 0

    init {
        ComposeBox.show(
            compose,
            Modifier.layout { measurable, constraints ->
                val own = contentHeight.value
                val box = measurable.measure(constraints.copy(minWidth = 0, minHeight = 0))
                layout(constraints.maxWidth, own) { box.place(0, 0) }
            },
        )
        addView(compose, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    }

    override fun requestLayout() {
        requests++
        super.requestLayout()
    }
}

/**
 * Compose content in an app's native view grows after the page came to rest (#757). Compose measures itself here, with
 * the real frames of the window. The root is smaller than the window and not at its corner. Needs the JNI libraries.
 */
class ComposeGrowsDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: ComponentActivity
    private lateinit var root: BakeNativeRootView
    private lateinit var widget: GrowingCompose
    private val density = instrumentation.targetContext.resources.displayMetrics.density

    private fun px(dp: Int) = (dp * density).toInt()

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun rest() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    @Before fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ComposeTestActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ComponentActivity
        main {
            BakeNativeCustomViewRegistry.register(object : NativeView<GrowingCompose> {
                override fun definition() = ViewDefinition<GrowingCompose> {
                    Name(NAME)
                    View { context -> GrowingCompose(context, px(20)).also { widget = it } }
                }
            })
            root = BakeNativeRootView(activity)
            val parent = FrameLayout(activity)
            val size = FrameLayout.LayoutParams(px(280), px(160))
            size.leftMargin = px(24)
            size.topMargin = px(120)
            parent.addView(root, size)
            activity.setContentView(parent)
            root.loadBundle(null, app().toByteArray(), 280f, 160f)
            root.hydrate()
        }
        rest()
    }

    @After fun close() = main {
        BakeNativeCustomViewRegistry.unregister(NAME)
        activity.finish()
    }

    @Test fun composeContentThatGrowsIsLaidOutAgain() {
        val box = widget.width to widget.height
        assertTrue("the box has its size: $box", box.first >= px(200) && box.second >= px(100))
        assertEquals("at first", box.first to px(20), widget.compose.width to widget.compose.height)
        for (height in listOf(px(40), px(60))) {
            widget.requests = 0
            main { widget.contentHeight.value = height }
            rest()
            assertTrue("Compose asked Android for a layout", widget.requests > 0)
            assertEquals("height of the Compose view", height, widget.compose.height)
            assertEquals("the box keeps its size", box, widget.width to widget.height)
        }
    }

    private fun app() = """
        var own = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(NAME)});
        __bn.style(own, 3, 200, 0);
        __bn.style(own, 4, 100, 0);
        __bn.insert(__bn.root(), own, null);
        __bn.commit();
    """.trimIndent()

    private companion object {
        const val NAME = "ComposeGrowsWidget"
    }
}
