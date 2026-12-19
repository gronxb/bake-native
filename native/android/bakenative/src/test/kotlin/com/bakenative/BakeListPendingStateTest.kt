package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class BakeListPendingStateTest {
    @Test
    fun lastValidCommandWinsAndUnbindsStayOrdered() {
        val state = BakeListPendingState()
        with(state.next) {
            unbinds.addAll(listOf(5, 1, 1))
            geometry = true
            flags(7)
            flags(0)
            frame(4, 4, 4, 4)
            frame(1, 2, 3, 4)
            config(0, 9f, false)
            config(12, 30f, true)
            prepend(1, 2)
            prepend(2, 5)
            prepend(0, 4)
            prepend(3, 0)
            offset(2f, 1f, true)
            offset(5f, 6f, false)
            index(9, 8, false)
            index(10, 7, true)
            index(-1, 0, false)
        }
        state.flush {
            assertEquals(listOf(5, 1, 1), it.unbinds)
            assertTrue(it.geometry && it.hasFlags && it.hasConfig && it.hasFrame && it.hasOffset)
            assertEquals(0, it.flags)
            assertEquals(listOf(1, 2, 3, 4), listOf(it.left, it.top, it.right, it.bottom))
            assertEquals(Triple(12, 30f, true), Triple(it.count, it.extent, it.horizontal))
            assertEquals(2 to 5, it.prependSeq to it.delta)
            assertEquals(Triple(5f, 6f, false), Triple(it.x, it.y, it.animateOffset))
            assertEquals(Triple(10, 7, true), Triple(it.indexSeq, it.index, it.animateIndex))
        }
        repeat(2) {
            state.flush {
                assertTrue(it.unbinds.isEmpty())
                assertFalse(it.geometry || it.hasFlags || it.hasConfig || it.hasFrame || it.hasOffset)
                assertEquals(0, it.prependSeq)
                assertEquals(0, it.indexSeq)
            }
        }
    }

    @Test
    fun nestedFlushRestoresOuterMarkersAndKeepsNextCommit() {
        val state = BakeListPendingState()
        val original = state.next
        original.config(8, 25f, false)
        state.flush { outer ->
            outer.laidOut = true
            state.next.config(3, 10f, true)
            state.flush { inner ->
                assertNotSame(outer, inner)
                assertSame(inner, state.active)
                assertFalse(inner.laidOut)
                assertEquals(3, inner.count)
                inner.synced = true
                state.next.flags(9)
            }
            assertSame(outer, state.active)
            assertEquals(8, outer.count)
            assertTrue(outer.laidOut)
            assertFalse(outer.synced)
        }
        assertNull(state.active)
        state.flush {
            assertTrue(it.hasFlags)
            assertEquals(9, it.flags)
            assertFalse(it.hasConfig)
        }
        assertSame(original, state.next)
        assertFalse(state.next.laidOut)
    }

    @Test
    fun callbackFailureReleasesSnapshotWithoutDiscardingNewCommands() {
        val state = BakeListPendingState()
        state.next.flags(2)
        val failure = runCatching {
            state.flush {
                state.next.prepend(1, 3)
                error("callback")
            }
        }
        assertTrue(failure.isFailure)
        assertNull(state.active)
        state.flush {
            assertFalse(it.hasFlags)
            assertEquals(1 to 3, it.prependSeq to it.delta)
        }
    }

    @Test
    fun sequencesAreIndependentAndOnlyValidCommandsConsumeThem() {
        val state = BakeListPendingState()
        assertFalse(state.acceptIndex(0))
        assertFalse(state.acceptPrepend(-1, 1))
        assertFalse(state.acceptPrepend(5, 0))
        assertTrue(state.acceptPrepend(5, 2))
        assertTrue(state.acceptIndex(5))
        state.flush {}
        assertFalse(state.acceptPrepend(5, 3))
        assertFalse(state.acceptIndex(5))
        assertTrue(state.acceptIndex(1))
        assertTrue(state.acceptPrepend(1, 2))
    }
}
