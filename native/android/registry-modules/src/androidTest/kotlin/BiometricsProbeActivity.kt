@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.biometrics

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.bakenative.modules.invokeAsync

/**
 * Calls the biometrics module as JS does, against the real system, and logs the answer (tag BioProbe). For an
 * emulator, driven by tools/android-biometrics-probe/run.sh: --es id 3 --es call authenticate --es pin default|false|true
 */
class BiometricsProbeActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        run(intent)
    }

    override fun onNewIntent(intent: Intent) = run(intent)

    private fun run(intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val call = intent.getStringExtra("call") ?: return
        val options = mutableMapOf<String, Any?>("promptMessage" to "Probe $id")
        intent.getStringExtra("pin")?.takeIf { it != "default" }?.let { options["disableDeviceFallback"] = it == "true" }
        val module = BiometricsModule(this)
        // Not caught here: an Error on the main thread ends the app, and the script then finds no answer.
        Thread {
            val answer = try {
                if (call == "authenticate") module.invokeAsync(call, options) else module.invokeAsync(call)
            } catch (e: Exception) {
                "threw $e"
            }
            Log.i("BioProbe", "#$id $answer")
        }.start()
    }
}
