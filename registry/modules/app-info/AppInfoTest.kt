@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.appinfo

import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invoke
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** AppInfo.kt's members as JS reads them (`invoke`), without a runtime or a device. */
class AppInfoTest {
    private val values = AppInfoModule.Values(
        appVersion = "1.4.2", buildNumber = "17", bundleId = "com.example.app",
        deviceModel = "Pixel 9", deviceName = "Ada's Pixel", osName = "Android", osVersion = "15", androidApiLevel = 35,
    )

    @Test fun constantsAreTheValues() {
        val m = AppInfoModule(null, values)
        assertEquals("1.4.2", m.invoke("appVersion"))
        assertEquals("17", m.invoke("buildNumber"))
        assertEquals("com.example.app", m.invoke("bundleId"))
        assertEquals("Pixel 9", m.invoke("deviceModel"))
        assertEquals("Ada's Pixel", m.invoke("deviceName"))
        assertEquals("Android", m.invoke("osName"))
        assertEquals("15", m.invoke("osVersion"))
        assertEquals(35.0, m.invoke("androidApiLevel"))
    }

    @Test fun android12And12LHaveDistinctApiLevels() {
        for (sdk in listOf(31, 32)) {
            val m = AppInfoModule(null, values.copy(osVersion = "12", androidApiLevel = sdk))
            assertEquals("12", m.invoke("osVersion"))
            assertEquals(sdk.toDouble(), m.invoke("androidApiLevel"))
        }
    }

    @Test fun missingValuesAreNull() {
        val m = AppInfoModule(
            null,
            values.copy(appVersion = null, buildNumber = null, bundleId = null, deviceModel = null, deviceName = null, osVersion = ""),
        )
        assertNull(m.invoke("appVersion"))
        assertNull(m.invoke("buildNumber"))
        assertNull(m.invoke("bundleId"))
        assertNull(m.invoke("deviceModel"))
        assertNull(m.invoke("deviceName"))
        assertEquals("Android", m.invoke("osName"))
        assertEquals("", m.invoke("osVersion"))
    }

    @Test fun requiresContextOrValues() {
        assertThrows(IllegalArgumentException::class.java) { AppInfoModule(null, null) }
    }

    @Test fun unknownMemberAndAsyncInvocationFailClosed() {
        val m = AppInfoModule(null, values)
        val unknown = assertThrows(BakeNativeModuleError::class.java) { m.invoke("noSuchMember") }
        assertEquals("E_UNKNOWN_FUNCTION", unknown.code)
        val wrongMode = assertThrows(BakeNativeModuleError::class.java) { m.invokeAsync("osName") }
        assertEquals("E_NATIVE", wrongMode.code)
    }
}
