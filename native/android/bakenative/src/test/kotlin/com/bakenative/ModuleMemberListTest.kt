package com.bakenative

import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeSpecModule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** `__bnAllowedMethods`: the members that a root names, so that `hasNative('Linking.openURL')` is the truth. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ModuleMemberListTest {
    private class Named(name: String, private vararg val functions: String) : BakeNativeSpecModule(name) {
        override fun members() = functions.map { name -> BakeNativeGenerated.function(name, emptyList(), "string") { name } }
    }

    private fun <T> root(use: (BakeNativeRootView) -> T): T {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        return try {
            use(root)
        } finally {
            root.destroy()
        }
    }

    @Test
    fun aRootWithoutModulesOfTheAppNamesTheBuiltinOnes() = root { root ->
        val members = root.host.moduleMembers
        assertEquals(BUILTIN_MODULES, members.keys)
        assertEquals(listOf("impact", "notification", "selection"), members["Haptics"]?.sorted())
    }

    @Test
    fun aModuleOfTheAppNamesItsMembersAndACopyReplacesTheBuiltinListWhole() = root { root ->
        root.registerModule(Named("Shop", "open", "close"))
        root.registerModule(Named("Linking", "openShop"))
        assertEquals(listOf("close", "open"), root.host.moduleMembers["Shop"]?.sorted())
        assertEquals(listOf("openShop"), root.host.moduleMembers["Linking"])
    }

    @Test
    fun aModuleThatIsOnlyAHandlerHasNoList() = root { root ->
        root.registerModule(Named("Shop", "open"))
        root.registerModule("Shop") { _, _ -> null }
        root.registerModule("Linking") { _, _ -> null }
        root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve(null) }
        for (name in listOf("Shop", "Linking", "Share")) assertNull(name, root.host.moduleMembers[name])
        assertEquals(BUILTIN_MODULES - setOf("Linking", "Share"), root.host.moduleMembers.keys)
    }

    /** On Android the constants replace the built-in module whole: its methods answer null, so they are not named. */
    @Test
    fun constantsAloneNameTheirKeysAlsoForABuiltinModule() = root { root ->
        root { other ->
            root.registerModuleConstants("Linking", mapOf("scheme" to "shop", "host" to null))
            root.registerModuleConstants("Shop", mapOf("currency" to "USD"))
            assertEquals(listOf("host", "scheme"), root.host.moduleMembers["Linking"]?.sorted())
            assertEquals(listOf("currency"), root.host.moduleMembers["Shop"])
            assertEquals(6, other.host.moduleMembers["Linking"]?.size)
            assertNull(other.host.moduleMembers["Shop"])
        }
    }

    @Test
    fun aTypedModuleOrAHandlerAfterConstantsReplacesTheirList() = root { root ->
        for (name in listOf("Shop", "Linking")) root.registerModuleConstants(name, mapOf("currency" to "USD"))
        root.registerModule(Named("Shop", "open"))
        root.registerModule("Linking") { _, _ -> null }
        assertEquals(listOf("open"), root.host.moduleMembers["Shop"])
        assertNull(root.host.moduleMembers["Linking"])
    }

    /**
     * Constants replace the handler for direct answers and leave the one for promises. What that one has nobody can
     * say, so there is no list: a name must not be missing for a call that works.
     */
    @Test
    fun constantsAfterATypedModuleOrAnAsyncHandlerNameNothing() = root { root ->
        root.registerModule(Named("Shop", "open"))
        root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve("sent") }
        for (name in listOf("Shop", "Share")) {
            root.registerModuleConstants(name, mapOf("currency" to "USD"))
            assertNull(name, root.host.moduleMembers[name])
        }
        assertNull("a direct method of the typed module", root.host.customModules.getValue("Shop")("open", emptyList()))
        var sent: Any? = null
        root.host.customAsyncModules.getValue("Share")("share", emptyList(), { sent = it }, {})
        assertEquals("the handler for promises", "sent", sent)
    }

    @Test
    fun eachRootNamesItsOwnModules() = root { first ->
        root { second ->
            first.registerModule(Named("Shop", "open"))
            second.registerModule(Named("Linking", "openShop"))
            assertEquals(listOf("open"), first.host.moduleMembers["Shop"])
            assertNull(second.host.moduleMembers["Shop"])
            assertEquals(6, first.host.moduleMembers["Linking"]?.size)
            assertEquals(listOf("openShop"), second.host.moduleMembers["Linking"])
        }
    }
}
