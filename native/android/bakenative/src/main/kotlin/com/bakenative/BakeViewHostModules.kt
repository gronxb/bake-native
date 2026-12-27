package com.bakenative

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.Settings
import android.util.Log
import androidx.annotation.RequiresApi
import com.bakenative.modules.PromiseHandle
import com.bakenative.newer.Vibrator31
import java.util.concurrent.atomic.AtomicBoolean

internal fun BakeViewHost.writeStorageScalar(key: String, value: String) {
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

internal fun BakeViewHost.readStorageScalar(key: String): String? {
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

internal fun BakeViewHost.hostActivity(): Activity? = context.findHostActivity()

internal fun Context.findHostActivity(): Activity? {
    var ctx = this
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
    return invokeModuleWithReqId(reqId, module, method, args)
}

internal fun BakeViewHost.invokeModuleWithReqId(
    reqId: Int,
    module: String,
    method: String,
    args: List<Any?> = emptyList(),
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
            "BakeDialogs.canPresentAlert" -> arrayOf(1, alerts.available())
            "BakeDialogs.dismissAlert" -> {
                alerts.dismiss(argString(args, 0))
                arrayOf(1, null)
            }
            "BakeDialogs.alert", "BakeDialogs.confirm", "BakeDialogs.prompt", "BakeDialogs.showAlert" ->
                alerts.present(reqId, method, args)
            else -> invokeBuiltinModuleTyped(module, method, args)
        }
    } catch (t: Throwable) {
        formatModuleThrowable(t)
    }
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
        // Core asks when it creates the first node of a view (views.js). The first answer is no when the
        // baked first screen already needed the view and got an empty box for it.
        "BakeViews.isRegistered" -> {
            val typeId = (args.firstOrNull() as? Number)?.toInt() ?: -1
            arrayOf(1, !missingViewTypes.remove(typeId) && BakeNativeCustomViewRegistry.isRegistered(typeId))
        }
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
            if (!hasUrlScheme(raw)) return arrayOf(-1, "E_ARGUMENT: invalid URL: $raw")
            val url = validateOpenUrl(raw) ?: return arrayOf(-1, "E_ARGUMENT: refused URL scheme: $raw")
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                context.startActivity(intent)
            } catch (e: ActivityNotFoundException) {
                return arrayOf(-1, "E_UNAVAILABLE: no app opens $url")
            }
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
        "Keyboard.dismiss", "Keyboard.isVisible", "Keyboard.getHeight" -> {
            arrayOf(1, onKeyboardCommand?.invoke(method, args))
        }
        "BakeCloseRequest.exitApp" -> {
            hostActivity()?.finish()
            arrayOf(1, null)
        }
        "BakeCloseRequest.setHasTargets" -> {
            val hasTargets = args.firstOrNull() as? Boolean ?: false
            onCloseTargetsChanged?.invoke(hasTargets)
            arrayOf(1, null)
        }
        else -> arrayOf(-1, "unknown Android module call: $module.$method")
    }
}

/** Whether this run of the app named the missing permission. Only tests set it back. */
internal var missingVibrateWarned = false

@Suppress("DEPRECATION")
internal fun BakeViewHost.triggerHaptic(method: String) {
    try {
        val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
            Vibrator31.of(context)
        } else {
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        if (vibrator?.hasVibrator() == true) {
            vibrator.vibrate(if (Build.VERSION.SDK_INT >= 29) systemHaptic(method) else timedHaptic(method))
        }
    } catch (_: SecurityException) {
        warnMissingVibrate(context)
    }
}

/** An app without the permission gets no feedback and no error. A development build says so once. */
private fun warnMissingVibrate(context: Context) {
    if (missingVibrateWarned || (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
    missingVibrateWarned = true
    Log.w(
        "BakeNative",
        "Haptics: nothing vibrates, because the app has no VIBRATE permission. Add " +
            "<uses-permission android:name=\"android.permission.VIBRATE\" /> to AndroidManifest.xml, or " +
            "'android.permission.VIBRATE' to usesPermissions in bake.config.ts.",
    )
}

@RequiresApi(29)
private fun systemHaptic(method: String): VibrationEffect = when (method) {
    "selection" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
    "notification" -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
    else -> VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
}

/** Below API 29 an app cannot ask for the system's effects: short fixed times, two for a notification. */
private fun timedHaptic(method: String): VibrationEffect = when (method) {
    "selection" -> VibrationEffect.createOneShot(10, VibrationEffect.DEFAULT_AMPLITUDE)
    "notification" -> VibrationEffect.createWaveform(longArrayOf(0, 30, 100, 30), -1)
    else -> VibrationEffect.createOneShot(20, VibrationEffect.DEFAULT_AMPLITUDE)
}
