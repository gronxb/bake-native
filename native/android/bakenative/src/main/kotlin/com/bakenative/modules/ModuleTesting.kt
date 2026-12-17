package com.bakenative.modules

import com.bakenative.BakeNativeTestingApi
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Invokes a synchronous member or reads a constant on [this] module using the exact spec
 * conversions and [BakeNativeModuleError] codes that JS observes.
 */
@BakeNativeTestingApi
fun BakeNativeModule.invoke(name: String, vararg args: Any?): Any? {
    val member = members().firstOrNull { it.name == name }
        ?: throw BakeNativeModuleError("E_UNKNOWN_FUNCTION", name)
    member.value?.let { return it() }
    member.call?.let { return it(args.toList()) }
    throw BakeNativeModuleError("E_NATIVE", "$name is not a synchronous member")
}

/**
 * Invokes an `AsyncFunction` member on [this] module and blocks until its promise settles,
 * rethrowing any rejection as a [BakeNativeModuleError] with its original error code.
 */
@BakeNativeTestingApi
fun BakeNativeModule.invokeAsync(name: String, vararg args: Any?): Any? {
    val member = members().firstOrNull { it.name == name }
        ?: throw BakeNativeModuleError("E_UNKNOWN_FUNCTION", name)
    val callAsync = member.callAsync
        ?: throw BakeNativeModuleError("E_NATIVE", "$name is not an async member")
    val latch = CountDownLatch(1)
    var resolved: Any? = null
    var rejected: String? = null
    val handle = PromiseHandle(
        resolveValue = { value ->
            resolved = value
            latch.countDown()
        },
        rejectError = { error ->
            rejected = error
            latch.countDown()
        },
    )
    callAsync(args.toList(), handle)
    if (!latch.await(15, TimeUnit.SECONDS)) {
        throw BakeNativeModuleError("E_TIMEOUT", "async member $name did not settle within 15s")
    }
    rejected?.let { msg ->
        val sep = msg.indexOf(": ")
        if (sep > 0) throw BakeNativeModuleError(msg.substring(0, sep), msg.substring(sep + 2))
        throw BakeNativeModuleError("E_NATIVE", msg)
    }
    return resolved
}

/**
 * Subscribes to an event member on [this] module and returns its [BakeNativeSubscription].
 */
@BakeNativeTestingApi
fun BakeNativeModule.subscribe(name: String, emit: (Any?) -> Unit): BakeNativeSubscription {
    val member = members().firstOrNull { it.name == name }
        ?: throw BakeNativeModuleError("E_UNKNOWN_FUNCTION", name)
    val sub = member.subscribe
        ?: throw BakeNativeModuleError("E_NATIVE", "$name is not an event member")
    return sub(emit)
}
