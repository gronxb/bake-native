package com.bakenative.modules

import java.util.concurrent.Executors
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

/**
 * What the generated `<Name>Spec` classes build members and convert values with. Generated code
 * only: a module is a spec and a class that extends its `<Name>Spec`.
 */
object BakeNativeGenerated {
    /** Where `suspend` members start (they may switch dispatchers themselves). */
    private val background = Executors.newCachedThreadPool { r -> Thread(r, "bakenative-module").apply { isDaemon = true } }

    /** A synchronous member: runs on the JS thread, returns to JS directly. */
    fun function(name: String, parameters: List<BakeNativeMember.Parameter>, returns: String, call: (List<Any?>) -> Any?) =
        BakeNativeMember(name, BakeNativeMember.Kind.FUNCTION, parameters, returns, call = { args ->
            count(args, parameters.size)
            call(args)
        }, callAsync = null, value = null)

    /**
     * A member returning a Promise: [body] runs as a coroutine started on a background thread; its
     * result or exception settles the promise once.
     */
    fun asyncFunction(name: String, parameters: List<BakeNativeMember.Parameter>, returns: String, body: suspend (List<Any?>) -> Any?) =
        BakeNativeMember(name, BakeNativeMember.Kind.ASYNC_FUNCTION, parameters, returns, call = null, callAsync = { args, handle ->
            count(args, parameters.size)
            background.execute {
                val work: suspend () -> Any? = { body(args) }
                work.startCoroutine(Continuation(EmptyCoroutineContext) { result ->
                    result.fold({ handle.resolve(it) }, { handle.reject(argumentError(it)) })
                })
            }
        }, value = null)

    /**
     * An event (`native.M.onX(listener)` in JS): [subscribe] starts the native source with an emitter
     * of JS values, when JS's first listener comes; its [BakeNativeSubscription] stops it after the last
     * one goes. Values emitted after the stop are dropped.
     */
    fun event(name: String, returns: String, subscribe: ((Any?) -> Unit) -> BakeNativeSubscription) =
        BakeNativeMember(name, BakeNativeMember.Kind.EVENT, emptyList(), returns, call = null, callAsync = null, value = null, subscribe = { emit ->
            val live = java.util.concurrent.atomic.AtomicBoolean(true)
            val inner = subscribe { v -> if (live.get()) emit(v) }
            BakeNativeSubscription {
                if (live.getAndSet(false)) inner.cancel()
            }
        })

    /** A value computed once per runtime, when the module is installed. */
    fun constant(name: String, returns: String, get: () -> Any?) =
        BakeNativeMember(name, BakeNativeMember.Kind.CONSTANT, emptyList(), returns, call = null, callAsync = null, value = get)

    private fun count(args: List<Any?>, n: Int) {
        if (args.size > n) {
            throw BakeNativeModuleError("E_ARGUMENT", "expected ${if (n == 0) "no" else "at most $n"} argument${if (n == 1) "" else "s"}, got ${args.size}")
        }
    }

    private fun argumentError(t: Throwable): Throwable =
        if (t is BakeNativeTypeMismatch) BakeNativeModuleError("E_ARGUMENT", "expected ${t.expected}, got ${t.got}") else t

    fun mismatch(expected: String, value: Any?) = BakeNativeTypeMismatch(expected, BakeNativeTypeMismatch.describe(value))

    fun string(v: Any?): String = v as? String ?: throw mismatch("string", v)
    fun boolean(v: Any?): Boolean = v as? Boolean ?: throw mismatch("boolean", v)
    fun double(v: Any?): Double = if (v is Number) v.toDouble() else throw mismatch("number", v)
    /** A 64-bit integer, as Swift's `Int(exactly:)` and Rust's i64 take it. */
    fun long(v: Any?): Long {
        val d = double(v)
        if (d != Math.rint(d) || d < -9.223372036854775808e18 || d >= 9.223372036854775808e18) throw mismatch("integer", v)
        return d.toLong()
    }

    /** An array; [typeScript] names it in a mismatch (`string[]`), an element's names its index. */
    fun <T> list(v: Any?, typeScript: String, item: (Any?) -> T): List<T> {
        val a = v as? List<*> ?: throw mismatch(typeScript, v)
        return a.mapIndexed { i, x ->
            try { item(x) } catch (e: BakeNativeTypeMismatch) { throw BakeNativeTypeMismatch("${e.expected} at [$i]", BakeNativeTypeMismatch.describe(x)) }
        }
    }

    /** A `Record<string, T>`; [typeScript] names it in a mismatch. */
    fun <T> map(v: Any?, typeScript: String, item: (Any?) -> T): Map<String, T> {
        val m = v as? Map<*, *> ?: throw mismatch(typeScript, v)
        return m.entries.associate { (k, x) -> k.toString() to item(x) }
    }

    /** Argument [i] (a missing one is null: optional parameters may be left out). */
    fun <T> argument(args: List<Any?>, i: Int, read: (Any?) -> T): T = try {
        read(args.getOrNull(i))
    } catch (e: BakeNativeTypeMismatch) {
        throw BakeNativeModuleError("E_ARGUMENT", "argument $i: expected ${e.expected}, got ${if (i < args.size) e.got else "undefined"}")
    } catch (e: BakeNativeModuleError) {
        throw BakeNativeModuleError(e.code, "argument $i: ${e.message}")
    }

    /** A record's JS object, or a type mismatch naming the record's TypeScript type. */
    fun record(v: Any?, record: String, typeScript: String): Map<*, *> = v as? Map<*, *> ?: throw mismatch(typeScript, v)

    /**
     * Field [key] of a record (`ShareContent: missing field "url"`, `...: field "url" expected string,
     * got number 1`, a nested record's `Drawing.points: Point: ...`).
     */
    fun <T> field(o: Map<*, *>, record: String, key: String, optional: Boolean, read: (Any?) -> T): T {
        if (!o.containsKey(key) && !optional) throw BakeNativeModuleError("E_ARGUMENT", "$record: missing field \"$key\"")
        return try {
            read(o[key])
        } catch (e: BakeNativeTypeMismatch) {
            throw BakeNativeModuleError("E_ARGUMENT", "$record: field \"$key\" expected ${e.expected}, got ${e.got}")
        } catch (e: BakeNativeModuleError) {
            throw BakeNativeModuleError(e.code, "$record.$key: ${e.message}")
        }
    }
}

abstract class BakeNativeModule {
    /** JS name: `native.<name>`. */
    abstract val name: String

    /** What JS sees, built by the module or generated from its spec. */
    abstract fun members(): List<BakeNativeMember>

    /**
     * Lets go of what the module holds open for its root, such as a recorder or a window flag. The
     * root calls it on the main thread when it closes, and when a reload replaces its document.
     *
     * JavaScript has ended by then, so do not call it. Do not wait or block: closing a screen must
     * not stall the app, so give slow work to another thread. The call can come more than once,
     * and after a reload the module is used again. An exception is logged and stops nothing else.
     */
    open fun releaseResources() {}

    /** The last document that called this module, whichever root it is in. See InstalledModules. */
    internal var lastDocument: Any? = null
}

/** The base of every generated `<Name>Spec`: the name comes from the spec. */
abstract class BakeNativeSpecModule(final override val name: String) : BakeNativeModule()

/**
 * A JS `Error` (`err.message`, `err.code`). Throw it from a member; JS can branch on [code].
 */
class BakeNativeModuleError(val code: String, override val message: String) : Exception(message) {
    /** `E_NATIVE` with [message]. */
    constructor(message: String) : this("E_NATIVE", message)

    override fun toString() = "$message ($code)"

    companion object {
        /** Any throwable as the error JS gets (unlabeled). */
        internal fun from(t: Throwable): BakeNativeModuleError = when (t) {
            is BakeNativeModuleError -> t
            is BakeNativeTypeMismatch -> BakeNativeModuleError("E_ARGUMENT", "expected ${t.expected}, got ${t.got}")
            else -> BakeNativeModuleError("E_NATIVE", t.message ?: t.toString())
        }
    }


}

class BakeNativeMember internal constructor(
    val name: String,
    val kind: Kind,
    val parameters: List<Parameter>,
    /** TypeScript type of the result (the resolved value for async functions). */
    val returns: String,
    internal val call: ((List<Any?>) -> Any?)?,
    internal val callAsync: ((List<Any?>, PromiseHandle) -> Unit)?,
    internal val value: (() -> Any?)?,
    /** An event: starts the native source with the emitter of JS values; the result stops it. */
    internal val subscribe: (((Any?) -> Unit) -> BakeNativeSubscription)? = null,
) {
    enum class Kind(val raw: String) { FUNCTION("function"), ASYNC_FUNCTION("asyncFunction"), CONSTANT("constant"), EVENT("event") }

    /** A parameter as the spec declares it; [type] is TypeScript. */
    data class Parameter(val name: String?, val type: String, val optional: Boolean)
}

/**
 * What an event member returns (`fun onTick(emit: (Long) -> Unit): BakeNativeSubscription`): [cancel]
 * stops the native source. The glue calls it once, when JS's last listener goes (or the root closes),
 * and drops values emitted after that.
 */
fun interface BakeNativeSubscription {
    fun cancel()
}
/** A JS value of the wrong type (`expected` / `got` as TypeScript-ish names). */
class BakeNativeTypeMismatch(val expected: String, val got: String) : Exception("expected $expected, got $got") {
    companion object {
        /** `null`, `boolean true`, `number 3`, `string "…"`, `array`, `object`. */
        fun describe(v: Any?): String = when (v) {
            null, Unit -> "null"
            is Boolean -> "boolean $v"
            is Number -> {
                val d = v.toDouble()
                "number " + if (d == Math.rint(d) && Math.abs(d) < 1e15) d.toLong().toString() else d.toString()
            }
            is String -> {
                val n = v.codePointCount(0, v.length)
                "string \"" + (if (n > 40) v.substring(0, v.offsetByCodePoints(0, 40)) + "…" else v) + "\""
            }
            is List<*> -> "array"
            is Map<*, *> -> "object"
            else -> v::class.simpleName ?: "value"
        }
    }
}
