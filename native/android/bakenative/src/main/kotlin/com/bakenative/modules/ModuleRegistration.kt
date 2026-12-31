package com.bakenative.modules

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.bakenative.BakeNativeRootView
import com.bakenative.constantCopy

// The root view passes structured values both ways: arguments arrive as lists, maps and primitives.
internal class PromiseHandle(private val resolveValue: (Any?) -> Unit, private val rejectError: (String) -> Unit) {
    fun resolve(value: Any?) = resolveValue(if (value == Unit) null else value)
    fun reject(error: Throwable) {
        val failure = BakeNativeModuleError.from(error)
        rejectError(failure.code + ": " + failure.message)
    }
}

/** Its own handler: closing a root clears the root's, and a late call must still be released. */
internal fun installedModules(): InstalledModules {
    val main = Handler(Looper.getMainLooper())
    return InstalledModules(
        onMain = { task -> main.post(task) },
        onFailure = { module, error -> Log.e(BakeNativeRootView.TAG, "native module ${module.name} failed to release", error) },
    )
}

internal fun BakeNativeRootView.installGeneratedModule(
    module: BakeNativeModule,
    subscriptions: MutableMap<String, BakeNativeSubscription>,
) {
    installedModules.add(module)
    val members = module.members().associateBy { it.name }
    // Compute each constant once. A throwing getter must not abort setup before JS can catch it.
    val constants = mutableMapOf<String, Any?>()
    val failures = mutableMapOf<String, BakeNativeModuleError>()
    for ((key, member) in members) {
        val get = member.value ?: continue
        try {
            constants[key] = constantCopy(get())
        } catch (error: Throwable) {
            if (error is VirtualMachineError || error is ThreadDeath) throw error
            failures[key] = BakeNativeModuleError.from(error)
        }
    }
    val name = module.name
    val names = members.keys.toList()
    host.moduleMembers.change { known ->
        setConstants(name, constants)
        registerModule(name) { method, args ->
            failures[method]?.let { throw it }
            val member = members[method] ?: throw BakeNativeModuleError("E_UNKNOWN_FUNCTION", method)
            installedModules.use(module)
            when {
                member.call != null -> member.call.invoke(args) ?: Unit
                member.subscribe != null -> {
                    val path = "$name.$method"
                    subscriptions.remove(path)?.cancel()
                    if (args.firstOrNull() == true && nativeHandle != 0L) {
                        subscriptions[path] = member.subscribe.invoke { value -> post { sendEvent(path, value) } }
                    }
                    Unit
                }
                else -> null
            }
        }
        registerAsyncModule(name) { method, args, resolve, reject ->
            checkNotNull(members.getValue(method).callAsync)(args, installedModules.promise(module, resolve, reject))
        }
        known.lists[name] = names
        if (failures.isNotEmpty()) known.failed[name] = failures.keys.toList()
    }
}
