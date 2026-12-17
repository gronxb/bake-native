package bakenative.app.cameraview

import android.content.Context
import android.widget.FrameLayout
import com.bakenative.BakeNativeCustomView
import org.json.JSONObject

/**
 * Registry view entry for `CameraView`.
 * `BakeViewHost` provides the built-in Camera2 + ZXing QR host view for
 * `BakeNativeCustomViewRegistry.typeIdFor("CameraView")`; apps can customize and register this view.
 */
class CameraViewView(context: Context) : FrameLayout(context), BakeNativeCustomView {
    private var eventEmitter: ((event: String, payloadJson: String?) -> Unit)? = null
    private var lastPayload: String = ""

    internal var active: Boolean = true
        private set
    internal var facing: String = "back"
        private set
    internal var barcodeTypes: List<String> = listOf("qr")
        private set
    internal var requestPermission: Boolean = false
        private set

    override fun applyCustomPayload(payload: String) {
        if (payload == lastPayload) return
        val obj = runCatching { JSONObject(payload) }.getOrNull() ?: return
        lastPayload = payload

        active = obj.optBoolean("active", true)
        facing = normalizeFacing(if (obj.isNull("facing")) null else obj.optString("facing", "back"))
        requestPermission = obj.optBoolean("requestPermission", false)

        val arr = obj.optJSONArray("barcodeTypes")
        barcodeTypes = if (arr != null) {
            val list = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val item = arr.optString(i, "").trim()
                if (item.isNotEmpty() && !list.contains(item)) list.add(item)
            }
            if (list.isNotEmpty()) list else listOf("qr")
        } else {
            listOf("qr")
        }
    }

    override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) {
        eventEmitter = emitter
    }

    internal fun emitPermission(granted: Boolean, status: String, canAskAgain: Boolean) {
        val normalizedStatus = when (status) {
            "granted", "denied", "undetermined" -> status
            else -> if (granted) "granted" else "denied"
        }
        val json = JSONObject()
            .put("granted", granted)
            .put("status", normalizedStatus)
            .put("canAskAgain", canAskAgain)
            .toString()
        eventEmitter?.invoke("permission", json)
    }

    internal fun emitBarcodeScanned(type: String, data: String) {
        val json = JSONObject()
            .put("type", type.ifBlank { "qr" })
            .put("data", data)
            .toString()
        eventEmitter?.invoke("barcodeScanned", json)
    }

    internal fun emitReady() {
        val json = JSONObject().put("facing", facing).toString()
        eventEmitter?.invoke("ready", json)
    }

    internal fun emitError(message: String) {
        val json = JSONObject().put("message", message).toString()
        eventEmitter?.invoke("error", json)
    }

    companion object {
        fun normalizeFacing(raw: String?): String = if (raw == "front") "front" else "back"
    }
}
