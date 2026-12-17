package bakenative.app.hinge

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import com.bakenative.generated.HingeSpec
import com.bakenative.generated.HingeState
import com.bakenative.generated.HingeStatus
import com.bakenative.modules.BakeNativeSubscription
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

class HingeModule(context: Context) : HingeSpec(), SensorEventListener, Application.ActivityLifecycleCallbacks {
    private val activity = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
        .filterIsInstance<Activity>().firstOrNull()
    private val manager = context.getSystemService(SensorManager::class.java)
    private class ListenerEntry(val emit: (HingeState?) -> Unit)
    private val listeners = CopyOnWriteArrayList<ListenerEntry>()
    private var job: Job? = null
    private var status = HingeStatus.UNKNOWN
    @Volatile private var sample: HingeState? = null

    private val main = Handler(Looper.getMainLooper())
    private var registered = false
    private val finishRead = Runnable { if (listeners.isEmpty()) detach(keepReading = true) }

    override fun isAvailable() = Build.VERSION.SDK_INT >= 30
    override fun getState(): HingeState? {
        // A synchronous read returns the last sample and requests a bounded refresh.
        // Polling alone must never keep a sensor or Activity subscription alive.
        if (listeners.isEmpty()) main.post {
            if (!registered && listeners.isEmpty()) {
                observe()
                if (registered) main.postDelayed(finishRead, 1000)
            }
        }
        return sample
    }
    override fun onChange(emit: (HingeState?) -> Unit): BakeNativeSubscription {
        val entry = ListenerEntry(emit)
        listeners.add(entry)
        main.post {
            main.removeCallbacks(finishRead)
            if (listeners.isNotEmpty()) observe()
        }
        val active = AtomicBoolean(true)
        return BakeNativeSubscription {
            if (!active.getAndSet(false)) return@BakeNativeSubscription
            listeners.remove(entry)
            main.post { if (listeners.isEmpty()) detach() }
        }
    }

    private fun observe() {
        val owner = activity ?: return
        if (!isAvailable() || owner.isDestroyed || registered ||
            manager?.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE) == null) return
        registered = true
        owner.registerActivityLifecycleCallbacks(this)
        start(owner)
    }

    private fun detach(keepReading: Boolean = false) {
        main.removeCallbacks(finishRead)
        if (!keepReading) sample = null
        if (!registered) return
        registered = false
        activity?.unregisterActivityLifecycleCallbacks(this)
        manager?.unregisterListener(this)
        job?.cancel()
        job = null
        status = HingeStatus.UNKNOWN
    }

    private fun start(activity: Activity) {
        if (job != null || !isAvailable()) return
        val sensor = manager?.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE) ?: return
        if (!manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI)) return
        job = CoroutineScope(Dispatchers.Main.immediate).launch {
            WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
                val fold = info.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
                handleFoldState(fold?.state)
            }
        }
    }

    internal fun handleFoldState(foldState: FoldingFeature.State?) {
        status = when (foldState) {
            FoldingFeature.State.HALF_OPENED -> HingeStatus.PARTIALLY_OPEN
            FoldingFeature.State.FLAT -> HingeStatus.FULLY_OPEN
            else -> HingeStatus.UNKNOWN
        }
        publish(sample?.copy(status = status))
    }

    internal fun handleAngle(angle: Double) {
        if (angle.isFinite()) publish(HingeState(angle.coerceIn(0.0, 180.0), status))
    }

    private fun publish(value: HingeState?) {
        if (sample == value) return
        sample = value
        for (listener in listeners) listener.emit(value)
    }

    override fun onSensorChanged(event: SensorEvent) {
        val angle = event.values?.firstOrNull()?.toDouble() ?: return
        handleAngle(angle)
    }
    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    override fun onActivityResumed(activity: Activity) = start(activity)
    override fun onActivityPaused(activity: Activity) {
        manager?.unregisterListener(this)
        job?.cancel()
        job = null
        status = HingeStatus.UNKNOWN
        publish(null)
    }
    override fun onActivityDestroyed(activity: Activity) {
        onActivityPaused(activity)
        detach()
        listeners.clear()
    }
    override fun onActivityCreated(activity: Activity, state: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
}
