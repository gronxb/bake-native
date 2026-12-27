package com.bakenative

import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.moduleMembers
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
        val members = root.moduleMembers()
        assertEquals(BUILTIN_MODULES, members.keys)
        assertEquals(listOf("impact", "notification", "selection"), members["Haptics"]?.sorted())
    }

    @Test
    fun aModuleOfTheAppNamesItsMembersAndACopyReplacesTheBuiltinListWhole() = root { root ->
        root.registerModule(Named("Shop", "open", "close"))
        root.registerModule(Named("Linking", "openShop"))
        assertEquals(listOf("close", "open"), root.moduleMembers()["Shop"]?.sorted())
        assertEquals(listOf("openShop"), root.moduleMembers()["Linking"])
    }

    @Test
    fun aModuleThatIsOnlyAHandlerHasNoList() = root { root ->
        root.registerModule(Named("Shop", "open"))
        root.registerModule("Shop") { _, _ -> null }
        root.registerModule("Linking") { _, _ -> null }
        root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve(null) }
        for (name in listOf("Shop", "Linking", "Share")) assertNull(name, root.moduleMembers()[name])
        assertEquals(BUILTIN_MODULES - setOf("Linking", "Share"), root.moduleMembers().keys)
    }

    @Test
    fun eachRootNamesItsOwnModules() = root { first ->
        root { second ->
            first.registerModule(Named("Shop", "open"))
            second.registerModule(Named("Linking", "openShop"))
            assertEquals(listOf("open"), first.moduleMembers()["Shop"])
            assertNull(second.moduleMembers()["Shop"])
            assertEquals(6, first.moduleMembers()["Linking"]?.size)
            assertEquals(listOf("openShop"), second.moduleMembers()["Linking"])
        }
    }
}
