// Lifecycle on Android: Application.ActivityLifecycleCallbacks with started/resumed activity
// counters to track active, inactive and background transitions. Spec: Lifecycle.native.ts next
// to this file. Copied into the app by `bake add lifecycle` (registry/modules/lifecycle); the app owns it.
package bakenative.app.lifecycle

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import android.os.Bundle
import com.bakenative.generated.AppLifecycleState
import com.bakenative.generated.LifecycleSpec
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** `native.Lifecycle` on Android. */
class LifecycleModule(context: Context) : LifecycleSpec() {
    private val app: Application? = (context.applicationContext ?: context) as? Application
    private val isActivity = context.unwrapActivity() != null
    private val started = AtomicInteger(if (isActivity) 1 else 0)
    private val resumed = AtomicInteger(if (isActivity) 1 else 0)
    private val stateLock = Any()
    @Volatile private var currentState: AppLifecycleState = AppLifecycleState.ACTIVE
    private val listeners = CopyOnWriteArrayList<(AppLifecycleState) -> Unit>()

    private val callbacks = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}

        override fun onActivityStarted(activity: Activity) {
            started.incrementAndGet()
            recompute()
        }

        override fun onActivityResumed(activity: Activity) {
            resumed.incrementAndGet()
            recompute()
        }

        override fun onActivityPaused(activity: Activity) {
            decrementFloorZero(resumed)
            recompute()
        }

        override fun onActivityStopped(activity: Activity) {
            decrementFloorZero(started)
            recompute()
        }

        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}

        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        app?.registerActivityLifecycleCallbacks(callbacks)
    }

    override fun getState(): AppLifecycleState = currentState

    override fun onStateChange(emit: (AppLifecycleState) -> Unit): BakeNativeSubscription {
        listeners.add(emit)
        return BakeNativeSubscription {
            listeners.remove(emit)
        }
    }

    private fun recompute() {
        val next = synchronized(stateLock) {
            val computed = when {
                resumed.get() > 0 -> AppLifecycleState.ACTIVE
                started.get() > 0 -> AppLifecycleState.INACTIVE
                else -> AppLifecycleState.BACKGROUND
            }
            if (computed == currentState) return
            currentState = computed
            computed
        }
        for (listener in listeners) {
            listener(next)
        }
    }

    companion object {
        private tailrec fun Context.unwrapActivity(): Activity? = when (this) {
            is Activity -> this
            is ContextWrapper -> baseContext?.unwrapActivity()
            else -> null
        }

        private fun decrementFloorZero(counter: AtomicInteger) {
            while (true) {
                val cur = counter.get()
                if (cur <= 0) return
                if (counter.compareAndSet(cur, cur - 1)) return
            }
        }
    }
}
