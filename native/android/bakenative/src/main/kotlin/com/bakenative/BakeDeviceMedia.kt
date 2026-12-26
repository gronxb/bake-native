package com.bakenative

import android.content.ContentResolver
import android.content.Context
import android.content.res.Configuration
import android.database.ContentObserver
import android.os.Build
import android.os.Handler
import android.provider.Settings
import android.view.InputDevice

/** What a device that points can do. `real`: its mouse exists, see [isReal]. */
internal class PointerSource(val sources: Int, val real: Boolean)

private fun PointerSource.has(source: Int) = (sources and source) == source

/**
 * The media features of the device, in the bits of `DeviceMedia::from_bits` in the core. The touch screen is the primary
 * pointer where there is one, except on a desk, as in Chromium's `touch_device_android.cc` and `TouchDevice.java`.
 */
internal fun deviceMediaBits(reducedMotion: Boolean, desk: Boolean, devices: List<PointerSource>): Int {
    fun mouse(of: PointerSource) = MOUSES.any(of::has)
    val coarse = devices.any { it.has(InputDevice.SOURCE_TOUCHSCREEN) }
    val fine = devices.any { mouse(it) || it.has(InputDevice.SOURCE_STYLUS) }
    val hover = devices.any { mouse(it) && (desk || it.real) }
    val touchFirst = coarse && !(desk && fine)
    var bits = if (reducedMotion) 1 else 0
    if (hover && (desk || !coarse)) bits = bits or 2
    if (touchFirst) bits = bits or 8 else if (fine) bits = bits or 4
    if (hover) bits = bits or 16
    if (fine) bits = bits or 32
    if (coarse) bits = bits or 64
    return bits
}

private val MOUSES = intArrayOf(InputDevice.SOURCE_MOUSE, InputDevice.SOURCE_TOUCHPAD, InputDevice.SOURCE_TRACKBALL)

/** Some phones have a built-in device that says it is a mouse and is none. */
private fun isReal(device: InputDevice): Boolean =
    if (Build.VERSION.SDK_INT >= 29) {
        device.isExternal
    } else {
        (device.sources and InputDevice.SOURCE_TOUCHSCREEN) != InputDevice.SOURCE_TOUCHSCREEN
    }

/** The battery saver stops animations too. That is no wish of the user, so only the setting counts, as in Chromium. */
private fun reducesMotion(resolver: ContentResolver): Boolean =
    Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

internal fun deviceMediaNow(context: Context): Int {
    val devices = InputDevice.getDeviceIds().toList().mapNotNull(InputDevice::getDevice)
        .filter { !it.isVirtual && it.isEnabled }
        .map { PointerSource(it.sources, isReal(it)) }
    val desk = (context.resources.configuration.uiMode and Configuration.UI_MODE_TYPE_MASK) == Configuration.UI_MODE_TYPE_DESK
    return deviceMediaBits(reducesMotion(context.contentResolver), desk, devices)
}

/** Tells a root in a window that the user turned animations off or on. */
internal class BakeMotionWatch {
    private var resolver: ContentResolver? = null
    private var observer: ContentObserver? = null

    fun start(context: Context, handler: Handler, changed: () -> Unit) {
        if (observer != null) return
        val own = object : ContentObserver(handler) {
            override fun onChange(selfChange: Boolean) = changed()
        }
        observer = own
        resolver = context.contentResolver.also {
            it.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, own)
        }
    }

    fun stop() {
        observer?.let { resolver?.unregisterContentObserver(it) }
        observer = null
        resolver = null
    }
}
