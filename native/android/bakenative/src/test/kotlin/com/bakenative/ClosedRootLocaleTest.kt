package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/** The language of a root that is closed: nothing is read, and no call gets its old handle (#890). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class ClosedRootLocaleTest {
    @get:Rule
    val folder = TemporaryFolder()

    @After
    fun tearDown() = NativeCalls.reset()

    @Test
    fun aClosedRootReadsAndSetsNoLanguage() {
        NativeCalls.reset()
        NativeCalls.prefetchesUser = true
        val bundle = folder.newFolder()
        File(bundle, "app.hbc").writeBytes(ByteArray(1))
        File(bundle, "manifest.json").writeText("{}")
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 7L
        root.resolveScreenAndLocale(7L, "{}", null, null, null)
        assertEquals(listOf("key", "resolve", "set en on 7"), NativeCalls.language)

        root.destroy()
        NativeCalls.language.clear()
        root.host.onSaveLocale = null
        root.language = "ar"
        root.loadBundle(bundle, 210f, 130f)
        // The handle a function read before the root was closed, and the one of a closed root.
        for (handle in listOf(7L, 0L)) assertNull(root.resolveScreenAndLocale(handle, "{}", null, null, null))
        root.jniSetLocale(7L, "ar", true, "ar", null, null, true)

        assertEquals(emptyList<String>(), NativeCalls.language)
        assertNull(root.host.onSaveLocale)
    }
}
