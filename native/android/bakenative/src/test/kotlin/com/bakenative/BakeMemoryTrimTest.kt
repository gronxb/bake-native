package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

/** When each root gets its trim. The roots are names here. */
class BakeMemoryTrimTest {
    private val tasks = ArrayList<Runnable>()
    private val frames = ArrayList<Runnable>()
    private val asked = ArrayList<String>()
    private val bad = HashSet<String>()
    private val memory = BakeMemoryTrim<String>(
        soon = { tasks.add(it) },
        nextFrame = { frames.add(it) },
        trim = { asked.add(it); it !in bad },
    )

    private fun run(queue: ArrayList<Runnable>) = queue.toList().also { queue.clear() }.forEach { it.run() }
    private fun take() = asked.sorted().also { asked.clear() }

    @Test
    fun theSystemAndTheAppTogetherGiveOneTrim() {
        memory.want("card", onlyWhileHidden = true)
        memory.want("card", onlyWhileHidden = false)
        assertEquals("never inside the warning", emptyList<String>(), asked)
        assertEquals(1, tasks.size)
        run(tasks)
        assertEquals(listOf("card"), take())
        assertEquals(0, tasks.size + frames.size)
    }

    @Test
    fun eachRootHasATaskOfItsOwn() {
        memory.want("card", onlyWhileHidden = false)
        memory.want("page", onlyWhileHidden = false)
        run(tasks)
        assertEquals(1, take().size)
        run(tasks)
        assertEquals(1, take().size)
        assertEquals(0, tasks.size + frames.size)
    }

    @Test
    fun aHeldRootWaitsForFramesAndTheOtherDoesNot() {
        bad += "held"
        memory.want("held", onlyWhileHidden = false)
        memory.want("free", onlyWhileHidden = false)
        repeat(2) { run(tasks) }
        assertEquals("free", take().single { it != "held" })
        repeat(3) {
            assertEquals("no task in a loop", 0, tasks.size)
            run(frames)
        }
        assertEquals(listOf("held", "held", "held"), take())
        bad.clear()
        run(frames)
        assertEquals(listOf("held"), take())
        assertEquals(0, tasks.size + frames.size)
    }

    /** The frame need not come any more: the app is in the background, or the screen is off. */
    @Test
    fun aNewRequestDoesNotWaitForTheFrame() {
        bad += "card"
        memory.want("card", onlyWhileHidden = false)
        run(tasks)
        assertEquals(listOf("card"), take())
        assertEquals(1, frames.size)

        bad.clear()
        memory.want("card", onlyWhileHidden = true)
        memory.want("card", onlyWhileHidden = true)
        assertEquals(1, tasks.size)
        run(tasks)
        assertEquals("without any frame", listOf("card"), take())

        bad += "card"
        memory.want("card", onlyWhileHidden = false)
        run(frames)
        assertEquals("the old frame does nothing", emptyList<String>(), take())
        run(tasks)
        assertEquals(listOf("card"), take())
        assertEquals("and the root waits for one frame, not two", 1, frames.size)
    }

    /** The screen goes off, and no warning comes with that. */
    @Test
    fun aWaitingRootThatGetsHiddenIsAskedAtOnce() {
        memory.hidden("other")
        assertEquals("hiding alone asks for nothing", 0, tasks.size + frames.size)
        bad += "card"
        memory.want("card", onlyWhileHidden = false)
        run(tasks)
        take()
        bad.clear()
        memory.hidden("card")
        run(tasks)
        assertEquals(listOf("card"), take())
        run(frames)
        assertEquals(emptyList<String>(), take())
    }

    @Test
    fun aRootThatIsShownAgainNeedsNoneUnlessTheWarningWasReal() {
        memory.want("card", onlyWhileHidden = true)
        memory.shown("card")
        run(tasks)
        assertEquals(emptyList<String>(), take())

        memory.want("card", onlyWhileHidden = false)
        memory.want("card", onlyWhileHidden = true)
        memory.shown("card")
        run(tasks)
        assertEquals(listOf("card"), take())
    }

    @Test
    fun aHiddenPageHasNoTouchAndNoFling() {
        assertEquals(0, trimScreen(visible = false, touched = true, coasting = true))
        assertEquals(1, trimScreen(visible = true, touched = false, coasting = false))
        assertEquals(2, trimScreen(visible = true, touched = true, coasting = false))
        assertEquals(2, trimScreen(visible = true, touched = false, coasting = true))
    }
}
