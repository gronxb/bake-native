package com.bakenative

import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A node ID is its slot (lower 32 bits) and the generation of the slot (upper 32 bits). Two nodes that got the
 * same slot 32,768 reuses apart have IDs that differ only above bit 48.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NodeViewKeyTest {
    private val earlier = (1L shl 32) or 17L
    private val later = (0x10001L shl 32) or 17L

    private val events = mutableListOf<Pair<Long, String>>()
    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { node, type, _, _ -> events.add(node to type) },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    private fun bind(id: Long) = BakeModalView(host.context).also {
        it.visibility = View.GONE
        host.setHandlersImpl(it, id, 0)
    }

    private fun show(id: Long) = host.invokeViewCommand(id, "Modal", "showModal")

    @Test
    fun theIdsDifferOnlyAboveBit48() {
        assertEquals(0L, (earlier xor later) and 0x0000FFFFFFFFFFFFL)
        assertEquals(1L shl 48, earlier xor later)
    }

    @Test
    fun eachIdHasItsOwnView() {
        val a = bind(earlier)
        val b = bind(later)
        assertSame(a, host.nodeViews[earlier]?.get())
        assertSame(b, host.nodeViews[later]?.get())
    }

    @Test
    fun aCommandReachesOnlyTheViewOfItsId() {
        val a = bind(earlier)
        val b = bind(later)
        show(earlier)
        assertEquals(View.VISIBLE, a.visibility)
        assertEquals(View.GONE, b.visibility)
        host.invokeViewCommand(earlier, "Modal", "hideOverlay")
        show(later)
        assertEquals(View.GONE, a.visibility)
        assertEquals(View.VISIBLE, b.visibility)
    }

    @Test
    fun anIdWithoutAViewReachesNoOther() {
        val b = bind(later)
        show(earlier)
        assertEquals(View.GONE, b.visibility)
    }

    @Test
    fun anEventNamesTheWholeId() {
        val a = View(host.context).also { host.setHandlersImpl(it, earlier, HANDLER_PRESS) }
        val b = View(host.context).also { host.setHandlersImpl(it, later, HANDLER_PRESS) }
        a.performClick()
        b.performClick()
        assertEquals(listOf(earlier to "press", later to "press"), events)
    }

    @Test
    fun removingOneKeepsTheOther() {
        for ((gone, kept) in listOf(earlier to later, later to earlier)) {
            val released = bind(gone)
            val stays = bind(kept)
            host.releaseViewResources(released)
            assertNull(host.nodeViews[gone])
            assertSame(stays, host.nodeViews[kept]?.get())
            show(kept)
            assertEquals(View.VISIBLE, stays.visibility)
            host.releaseViewResources(stays)
        }
    }
}
