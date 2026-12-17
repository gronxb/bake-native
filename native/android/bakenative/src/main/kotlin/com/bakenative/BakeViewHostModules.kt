package com.bakenative

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.widget.EditText
import android.widget.FrameLayout
import com.bakenative.modules.PromiseHandle
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

internal fun BakeViewHost.writeStorageScalarImpl(key: String, value: String) {
    when (val route = parseStorageKey(key)) {
        is StorageKeyRoute.Kv -> {
            val handler = customModules["KvStorage"] ?: return
            runCatching {
                handler.invoke("set", listOf(route.itemKey, value, mapOf("id" to route.storeId)))
            }
        }
        is StorageKeyRoute.Secure -> {
            val asyncHandler = customAsyncModules["SecureStorage"]
            if (asyncHandler != null) {
                runCatching { asyncHandler.invoke("setItem", listOf(route.itemKey, value), {}, {}) }
                return
            }
            val syncHandler = customModules["SecureStorage"]
            if (syncHandler != null) {
                runCatching { syncHandler.invoke("setItemSync", listOf(route.itemKey, value)) }
            }
        }
        is StorageKeyRoute.Prefs -> {
            prefs.edit().putString(route.key, encodeStorageDiskValue(value)).apply()
        }
        StorageKeyRoute.Invalid -> Unit
    }
}

internal fun BakeViewHost.readStorageScalarImpl(key: String): String? {
    return when (val route = parseStorageKey(key)) {
        is StorageKeyRoute.Kv -> {
            val handler = customModules["KvStorage"] ?: return null
            runCatching {
                handler.invoke("getString", listOf(route.itemKey, mapOf("id" to route.storeId))) as? String
            }.getOrNull()
        }
        is StorageKeyRoute.Secure -> {
            val handler = customModules["SecureStorage"] ?: return null
            runCatching {
                handler.invoke("getItemSync", listOf(route.itemKey)) as? String
            }.getOrNull()
        }
        is StorageKeyRoute.Prefs -> {
            val raw = prefs.getString(route.key, null) ?: return null
            val decoded = decodeStorageDiskValue(raw) ?: return null
            formatStorageScalar(decoded)
        }
        StorageKeyRoute.Invalid -> null
    }
}

internal fun BakeViewHost.hostActivity(): Activity? {
    var ctx = context
    while (ctx is ContextWrapper) {
        if (ctx is Activity) return ctx
        ctx = ctx.baseContext
    }
    return null
}

internal fun BakeViewHost.invokeModuleJsiImpl(
    reqId: Int,
    module: String,
    method: String,
    argsObj: Any?,
): Array<Any?> {
    val args = (argsObj as? List<*>) ?: emptyList<Any?>()
    return invokeModuleTyped(reqId, module, method, args)
}

internal fun BakeViewHost.invokeModuleWithReqId(
    reqId: Int,
    module: String,
    method: String,
    args: List<Any?> = emptyList(),
): Array<Any?> {
    return invokeModuleTyped(reqId, module, method, args)
}

internal fun BakeViewHost.invokeModuleTyped(
    reqId: Int,
    module: String,
    method: String,
    args: List<Any?>,
): Array<Any?> {
    return try {
        customModules[module]?.let { syncHandler ->
            val res = syncHandler(method, args)
            // null passes the call on to the module's async handler; Unit is a handled call with no value.
            if (res === Unit) return arrayOf(1, null)
            if (res != null || !customAsyncModules.containsKey(module)) return arrayOf(1, res)
        }
        customAsyncModules[module]?.let { handler ->
            val settled = AtomicBoolean(false)
            val resolve: (Any?) -> Unit = { value ->
                if (settled.compareAndSet(false, true)) {
                    mainHandler.post { onSettlePromise?.invoke(reqId.toLong(), true, value) }
                }
            }
            val reject: (String) -> Unit = { errMsg ->
                if (settled.compareAndSet(false, true)) {
                    mainHandler.post { onSettlePromise?.invoke(reqId.toLong(), false, errMsg) }
                }
            }
            try {
                handler(method, args, resolve, reject)
            } catch (error: Throwable) {
                // Starting async work can throw before returning, or after the first callback.
                PromiseHandle(resolve, reject).reject(error)
            }
            return arrayOf(2, null)
        }
        when ("$module.$method") {
            "Platform.delay" -> {
                val ms = ((args.firstOrNull() as? Number)?.toDouble() ?: 0.0).coerceAtLeast(0.0)
                val startNs = System.nanoTime()
                mainHandler.postDelayed({
                    val elapsed = (System.nanoTime() - startNs) / 1_000_000.0
                    onSettlePromise?.invoke(reqId.toLong(), true, Math.round(elapsed * 100.0) / 100.0)
                }, ms.toLong())
                arrayOf(2, null)
            }
            "Crypto.aesGcmEncryptAsync" -> {
                netPool.execute {
                    val res = aesGcmEncryptTyped(args)
                    mainHandler.post {
                        val ok = (res[0] as? Number)?.toInt() == 1
                        onSettlePromise?.invoke(reqId.toLong(), ok, res[1])
                    }
                }
                arrayOf(2, null)
            }
            "Crypto.aesGcmDecryptAsync" -> {
                netPool.execute {
                    val res = aesGcmDecryptTyped(args)
                    mainHandler.post {
                        val ok = (res[0] as? Number)?.toInt() == 1
                        onSettlePromise?.invoke(reqId.toLong(), ok, res[1])
                    }
                }
                arrayOf(2, null)
            }
            "BakeDialogs.alert" -> presentAlertDialog(reqId, argString(args, 0))
            "BakeDialogs.confirm" -> presentConfirmDialog(reqId, argString(args, 0))
            "BakeDialogs.prompt" -> presentPromptDialog(reqId, argString(args, 0), argString(args, 1))
            "BakeDialogs.showAlert" -> presentCustomAlertDialog(reqId, argString(args, 0))
            else -> invokeBuiltinModuleTyped(module, method, args)
        }
    } catch (t: Throwable) {
        formatModuleThrowable(t)
    }
}

private fun BakeViewHost.activeDialogActivity(): Activity? {
    val act = hostActivity()
    return if (act == null || act.isFinishing || act.isDestroyed) null else act
}

private fun BakeViewHost.presentAlertDialog(reqId: Int, msg: String): Array<Any?> {
    val act = activeDialogActivity()
        ?: return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
    mainHandler.post {
        var settled = false
        fun done() {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), true, null)
            }
        }
        try {
            AlertDialog.Builder(act)
                .setMessage(msg)
                .setPositiveButton(android.R.string.ok) { _, _ -> done() }
                .setOnCancelListener { done() }
                .setOnDismissListener { done() }
                .show()
        } catch (_: Throwable) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
            }
        }
    }
    return arrayOf(2, null)
}

private fun BakeViewHost.presentConfirmDialog(reqId: Int, msg: String): Array<Any?> {
    val act = activeDialogActivity()
        ?: return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
    mainHandler.post {
        var settled = false
        fun done(ok: Boolean) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), true, ok)
            }
        }
        try {
            AlertDialog.Builder(act)
                .setMessage(msg)
                .setPositiveButton(android.R.string.ok) { _, _ -> done(true) }
                .setNegativeButton(android.R.string.cancel) { _, _ -> done(false) }
                .setOnCancelListener { done(false) }
                .setOnDismissListener { done(false) }
                .show()
        } catch (_: Throwable) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
            }
        }
    }
    return arrayOf(2, null)
}

private fun BakeViewHost.presentPromptDialog(reqId: Int, msg: String, defaultVal: String): Array<Any?> {
    val act = activeDialogActivity()
        ?: return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
    mainHandler.post {
        var settled = false
        fun done(resultVal: Any?) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), true, resultVal)
            }
        }
        try {
            val editText = EditText(act).apply {
                isSingleLine = true
                setText(defaultVal)
                if (defaultVal.isNotEmpty()) {
                    setSelection(0, defaultVal.length)
                }
                contentDescription = "prompt input"
            }
            val padH = (20f * density).roundToInt()
            val padV = (8f * density).roundToInt()
            val container = FrameLayout(act).apply {
                setPadding(padH, padV, padH, padV)
                addView(
                    editText,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.WRAP_CONTENT,
                    ),
                )
            }
            AlertDialog.Builder(act)
                .setMessage(msg)
                .setView(container)
                .setPositiveButton(android.R.string.ok) { _, _ ->
                    done(editText.text?.toString() ?: "")
                }
                .setNegativeButton(android.R.string.cancel) { _, _ -> done(null) }
                .setOnCancelListener { done(null) }
                .setOnDismissListener { done(null) }
                .show()
        } catch (_: Throwable) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
            }
        }
    }
    return arrayOf(2, null)
}

private fun BakeViewHost.presentCustomAlertDialog(reqId: Int, raw: String): Array<Any?> {
    val act = activeDialogActivity()
        ?: return arrayOf(-1, "E_UNAVAILABLE: no Activity to present dialog")
    mainHandler.post {
        var settled = false
        fun done(index: Int) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), true, index)
            }
        }
        try {
            val spec = parseAlertDialogSpec(raw)
            val slots = assignAlertButtonSlots(spec.buttons)
            val builder = AlertDialog.Builder(act)
            if (spec.title.isNotEmpty()) builder.setTitle(spec.title)
            if (spec.message.isNotEmpty()) builder.setMessage(spec.message)
            slots.neutral?.let { slot ->
                val label = slot.text ?: ""
                builder.setNeutralButton(label) { _, _ -> done(slot.index) }
            }
            slots.negative?.let { slot ->
                val label = slot.text ?: ""
                builder.setNegativeButton(label) { _, _ -> done(slot.index) }
            }
            slots.positive?.let { slot ->
                val label = slot.text
                if (label != null) {
                    builder.setPositiveButton(label) { _, _ -> done(slot.index) }
                } else {
                    builder.setPositiveButton(android.R.string.ok) { _, _ -> done(slot.index) }
                }
            }
            builder.setCancelable(spec.cancelable)
            builder.setOnCancelListener { done(-1) }
            builder.setOnDismissListener { done(-1) }
            val dialog = builder.create()
            dialog.setCanceledOnTouchOutside(spec.cancelable)
            dialog.show()
        } catch (_: Throwable) {
            if (!settled) {
                settled = true
                onSettlePromise?.invoke(reqId.toLong(), false, "E_UNAVAILABLE: failed to present dialog")
            }
        }
    }
    return arrayOf(2, null)
}

internal fun BakeViewHost.invokeBuiltinModuleTyped(
    module: String,
    method: String,
    args: List<Any?>,
): Array<Any?> {
    return when ("$module.$method") {
        "Platform.info" -> arrayOf(
            1,
            linkedMapOf<String, Any?>(
                "os" to "android",
                "version" to Build.VERSION.RELEASE,
                "sdkInt" to Build.VERSION.SDK_INT.toDouble(),
                "hostProtocol" to 5.0,
            ),
        )
        "Platform.getOS" -> arrayOf(1, "android")
        "Clipboard.writeText", "Clipboard.setString" -> {
            val text = argString(args, 0)
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("bakenative", text))
            arrayOf(1, null)
        }
        "Clipboard.readText", "Clipboard.getString" -> {
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val txt = cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()
            arrayOf(1, txt)
        }
        "Linking.getInitialURL", "Linking.getInitialURLSync" -> {
            val url = initialUrl ?: hostActivity()?.intent?.dataString
            arrayOf(1, url?.takeIf { it.isNotEmpty() })
        }
        "Linking.canOpenURL" -> {
            val url = argString(args, 0).trim()
            val ok = when (classifyCanOpenUrl(url)) {
                CanOpenUrlDecision.ALLOW -> true
                CanOpenUrlDecision.DENY -> false
                CanOpenUrlDecision.RESOLVE_INTENT -> runCatching {
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                    context.packageManager.resolveActivity(intent, 0) != null
                }.getOrDefault(false)
            }
            arrayOf(1, ok)
        }
        "Linking.openURL" -> {
            val raw = argString(args, 0).trim()
            val url = validateOpenUrl(raw) ?: return arrayOf(-1, "refused URL scheme: $raw")
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            arrayOf(1, null)
        }
        "Linking.openSettings" -> {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            arrayOf(1, null)
        }
        "Linking.openNotificationSettings" -> {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            arrayOf(1, null)
        }
        "Storage.set", "Storage.setItem", "Storage.setItemSync" -> {
            if (args.size >= 2) {
                val k = argString(args, 0)
                val v = encodeStorageDiskValue(args[1])
                if (k.isNotEmpty()) prefs.edit().putString(k, v).apply()
            }
            arrayOf(1, null)
        }
        "Storage.get", "Storage.getItem", "Storage.getItemSync" -> {
            val k = argString(args, 0)
            val raw = prefs.getString(k, null)
            arrayOf(1, if (raw != null) decodeStorageDiskValue(raw) else null)
        }
        "Storage.remove", "Storage.removeItem", "Storage.removeItemSync" -> {
            val k = argString(args, 0)
            prefs.edit().remove(k).apply()
            arrayOf(1, null)
        }
        "Storage.clear" -> {
            prefs.edit().clear().apply()
            arrayOf(1, null)
        }
        "Storage.keys" -> arrayOf(1, ArrayList(prefs.all.keys))
        "Share.share" -> {
            val payload = parseSharePayload(args.firstOrNull())
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                if (payload.title.isNotEmpty()) putExtra(Intent.EXTRA_SUBJECT, payload.title)
                putExtra(Intent.EXTRA_TEXT, payload.text)
            }
            val chooser = Intent.createChooser(sendIntent, payload.chooserTitle).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
            arrayOf(1, linkedMapOf<String, Any?>("action" to "shared"))
        }
        "Haptics.impact", "Haptics.selection", "Haptics.notification" -> {
            triggerHaptic(method)
            arrayOf(1, null)
        }
        "WebSocket.open", "WebSocket.send", "WebSocket.close", "WebSocket.cancel" -> webSockets.invoke(method, args)
        "HttpStream.open" -> openHttpStreamTyped(args)
        "HttpStream.abort" -> abortHttpStreamTyped(args)
        "Crypto.aesGcmEncrypt" -> aesGcmEncryptTyped(args)
        "Crypto.aesGcmDecrypt" -> aesGcmDecryptTyped(args)
        "Keyboard.dismiss", "Keyboard.isVisible", "Keyboard.getHeight", "Keyboard.setAvoidanceMode" -> {
            arrayOf(1, onKeyboardCommand?.invoke(method, args))
        }
        "BakeCloseRequest.setHasTargets" -> {
            val hasTargets = args.firstOrNull() as? Boolean ?: false
            onCloseTargetsChanged?.invoke(hasTargets)
            arrayOf(1, null)
        }
        else -> arrayOf(-1, "unknown Android module call: $module.$method")
    }
}

@Suppress("DEPRECATION")
internal fun BakeViewHost.triggerHaptic(method: String) {
    try {
        val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        } else {
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        if (vibrator?.hasVibrator() == true) {
            val effect = when (method) {
                "selection" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                "notification" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            }
            vibrator.vibrate(effect)
        }
    } catch (_: Throwable) {
    }
}
