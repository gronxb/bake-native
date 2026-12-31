package com.bakenative

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class StartedTasksTest {
    private val thread = Executors.newSingleThreadExecutor()

    @After
    fun stop() {
        thread.shutdownNow()
    }

    @Test
    fun theEndWaitsForATaskAndForTheOneItStarts() {
        val tasks = StartedTasks(thread, limitMs = 10_000)
        val ran = mutableListOf<String>()
        tasks.execute {
            Thread.sleep(50)
            tasks.execute {
                Thread.sleep(50)
                ran += "second"
            }
            ran += "first"
        }
        tasks.end("a.test")
        assertEquals(listOf("first", "second"), ran)
    }

    @Test
    fun whatATaskThrowsFailsItsTest() {
        val tasks = StartedTasks(thread, limitMs = 10_000)
        val cause = IllegalStateException("no")
        tasks.execute { throw cause }
        val error = assertThrows(AssertionError::class.java) { tasks.end("a.test") }
        assertSame(cause, error.cause)
        assertTrue(error.message!!, "a.test" in error.message!!)
    }

    @Test
    fun aTaskThatDoesNotEndFailsItsTestAndIsStopped() {
        val tasks = StartedTasks(thread, limitMs = 50)
        val stopped = CountDownLatch(1)
        tasks.execute {
            try {
                CountDownLatch(1).await()
            } catch (_: InterruptedException) {
                stopped.countDown()
            }
        }
        val error = assertThrows(AssertionError::class.java) { tasks.end("a.test") }
        assertEquals("a background task of a.test does not end", error.message)
        stopped.await()
    }
}
