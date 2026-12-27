package com.bakenative

import android.app.Application
import android.os.AsyncTask
import java.lang.reflect.Method
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import org.robolectric.TestLifecycleApplication
import org.robolectric.shadows.ShadowPausedAsyncTask

/**
 * The app of every Robolectric test (`robolectric.properties`). A test is not over before its AsyncTasks are: their
 * messages are then in the main looper, which Robolectric empties next. A later one would run in the next test.
 */
class HostTestApplication : Application(), TestLifecycleApplication {
    private val tasks = StartedTasks(AsyncTask.SERIAL_EXECUTOR, limitMs = 10_000)

    override fun beforeTest(method: Method?) = ShadowPausedAsyncTask.overrideExecutor(tasks)

    override fun prepareTest(test: Any?) = Unit

    override fun afterTest(method: Method?) = tasks.end("${method?.declaringClass?.simpleName}.${method?.name}")
}

/** Runs what a test starts on [executor], and keeps it for the end of the test. */
internal class StartedTasks(private val executor: Executor, private val limitMs: Long) : Executor {
    private val started = ConcurrentLinkedQueue<FutureTask<Unit>>()

    override fun execute(task: Runnable) {
        val kept = FutureTask({ task.run() }, Unit)
        started += kept
        executor.execute(kept)
    }

    /** Waits for the tasks of [test], also for one that a task starts, and throws what they threw. */
    fun end(test: String) {
        while (true) {
            val task = started.poll() ?: return
            try {
                task.get(limitMs, TimeUnit.MILLISECONDS)
            } catch (error: ExecutionException) {
                throw AssertionError("a background task of $test failed", error.cause)
            } catch (_: TimeoutException) {
                task.cancel(true)
                throw AssertionError("a background task of $test does not end")
            }
        }
    }
}
