package com.bakenative

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log
import android.view.View
import android.widget.FrameLayout
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.ModuleArgument
import kotlin.reflect.typeOf
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Register the definition once. Its View factory creates a fresh widget for every rendered node. */
interface NativeView<V : View> {
    fun definition(): ViewDefinition<V>
}

typealias ViewEventEmitter = (String, Map<String, Any?>) -> Unit

class ViewDefinition<V : View>(build: Builder<V>.() -> Unit) {
    internal val name: String
    internal val factory: (Context, ViewEventEmitter) -> V
    internal val props: Map<String, (V, Any?) -> Unit>

    init {
        val builder = Builder<V>().apply(build)
        name = requireNotNull(builder.name) { "A native view needs a Name" }
        factory = requireNotNull(builder.factory) { "A native view needs a View factory" }
        props = builder.props.toMap()
    }

    class Builder<V : View> internal constructor() {
        internal var name: String? = null
        internal var factory: ((Context, ViewEventEmitter) -> V)? = null
        @PublishedApi internal val props = mutableMapOf<String, (V, Any?) -> Unit>()

        fun Name(name: String) {
            require(this.name == null && name.isNotBlank()) { "Invalid or repeated view name" }
            this.name = name
        }

        fun View(create: (Context) -> V) = View { context, _ -> create(context) }

        fun View(create: (Context, ViewEventEmitter) -> V) {
            require(factory == null) { "Duplicate View factory" }
            factory = create
        }

        /** Omitted nullable props reset to null. Invalid values leave the widget unchanged. */
        inline fun <reified T> Prop(name: String, crossinline apply: (V, T) -> Unit) {
            require(name.isNotBlank() && name !in props) { "Invalid or repeated prop: $name" }
            val argument = ModuleArgument<T>(typeOf<T>())
            props[name] = update@{ view, raw ->
                val value = try {
                    argument.read(listOf(raw), 0)
                } catch (_: BakeNativeModuleError) {
                    return@update
                }
                apply(view, value)
            }
        }
    }
}

internal class DefinedView<V : View>(
    context: Context,
    private val definition: ViewDefinition<V>,
) : FrameLayout(context), BakeNativeCustomView {
    private var emitter: ((String, String?) -> Unit)? = null
    private val widget = definition.factory(context) { name, payload ->
        emitter?.invoke(name, JSONObject(payload).toString())
    }

    // Null while the constructor of ViewGroup runs, which asks for a layout already.
    private val pass: NativeViewPass? = NativeViewPass(this, ::layOutWidget)
    private var checkedSize = false

    init { addView(widget) }

    /** Does not go up: a view of the engine on the way can hold a request and would stop this one. */
    override fun requestLayout() {
        pass?.ask()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        checkComposeOwner(widget, definition.name)
        if (!checkedSize) post(::warnWithoutSize)
    }

    /** After the first layout in a window. Only in a debuggable app, and once for each view. */
    private fun warnWithoutSize() {
        if (checkedSize || !isAttachedToWindow || !isShown) return
        checkedSize = true
        val debuggable = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        if (width > 0 && height > 0 || !debuggable) return
        Log.w(
            "BakeNative",
            "The native view ${definition.name} is $width x $height px, so it is not visible. " +
                "It does not get a size from its content. Give it one in its style, for example width and height.",
        )
    }

    // A list measures its rows, also before it is in a window. Compose throws when it is measured there.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        if (isAttachedToWindow) return super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        setMeasuredDimension(getDefaultSize(0, widthMeasureSpec), getDefaultSize(0, heightMeasureSpec))
    }

    // Bake positions custom views directly, without Android's parent measure pass.
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        pass?.run()
    }

    private fun layOutWidget() {
        widget.measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        widget.layout(0, 0, width, height)
    }

    override fun setCustomEventEmitter(emitter: ((String, String?) -> Unit)?) {
        this.emitter = emitter
    }

    override fun applyCustomPayload(payload: String) {
        val obj = try { JSONObject(payload) } catch (_: JSONException) { return }
        for ((name, apply) in definition.props) apply(widget, valueOf(obj.opt(name)))
    }

    private fun valueOf(raw: Any?): Any? = when (raw) {
        JSONObject.NULL -> null
        is JSONArray -> List(raw.length()) { valueOf(raw.opt(it)) }
        is JSONObject -> raw.keys().asSequence().associateWith { valueOf(raw.opt(it)) }
        else -> raw
    }
}
