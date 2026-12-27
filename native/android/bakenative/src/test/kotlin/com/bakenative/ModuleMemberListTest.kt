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

    private val BakeNativeRootView.lists get() = host.moduleMembers.read { HashMap(it) }

    @Test
    fun aRootWithoutModulesOfTheAppNamesTheBuiltinOnes() = root { root ->
        val members = root.lists
        assertEquals(BUILTIN_MODULES, members.keys)
        assertEquals(listOf("impact", "notification", "selection"), members["Haptics"]?.sorted())
    }

    @Test
    fun aModuleOfTheAppNamesItsMembersAndACopyReplacesTheBuiltinListWhole() = root { root ->
        root.registerModule(Named("Shop", "open", "close"))
        root.registerModule(Named("Linking", "openShop"))
        assertEquals(listOf("close", "open"), root.lists["Shop"]?.sorted())
        assertEquals(listOf("openShop"), root.lists["Linking"])
    }

    @Test
    fun aModuleThatIsOnlyAHandlerHasNoList() = root { root ->
        root.registerModule(Named("Shop", "open"))
        root.registerModule("Shop") { _, _ -> null }
        root.registerModule("Linking") { _, _ -> null }
        root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve(null) }
        for (name in listOf("Shop", "Linking", "Share")) assertNull(name, root.lists[name])
        assertEquals(BUILTIN_MODULES - setOf("Linking", "Share"), root.lists.keys)
    }

    /** On Android the constants replace the built-in module whole: its methods answer null, so they are not named. */
    @Test
    fun constantsAloneNameTheirKeysAlsoForABuiltinModule() = root { root ->
        root { other ->
            root.registerModuleConstants("Linking", mapOf("scheme" to "shop", "host" to null))
            root.registerModuleConstants("Shop", mapOf("currency" to "USD"))
            assertEquals(listOf("host", "scheme"), root.lists["Linking"]?.sorted())
            assertEquals(listOf("currency"), root.lists["Shop"])
            assertEquals(6, other.lists["Linking"]?.size)
            assertNull(other.lists["Shop"])
        }
    }

    @Test
    fun aTypedModuleOrAHandlerAfterConstantsReplacesTheirList() = root { root ->
        for (name in listOf("Shop", "Linking")) root.registerModuleConstants(name, mapOf("currency" to "USD"))
        root.registerModule(Named("Shop", "open"))
        root.registerModule("Linking") { _, _ -> null }
        assertEquals(listOf("open"), root.lists["Shop"])
        assertNull(root.lists["Linking"])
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
            assertNull(name, root.lists[name])
        }
        assertNull("a direct method of the typed module", root.host.customModules.getValue("Shop")("open", emptyList()))
        var sent: Any? = null
        root.host.customAsyncModules.getValue("Share")("share", emptyList(), { sent = it }, {})
        assertEquals("the handler for promises", "sent", sent)
    }

    @Test
    fun aRunningPageIsToldOnceForEachRegistrationThatChangesAList() = root { root ->
        val told = ArrayList<List<String>?>()
        var name = "Linking"
        root.registerModule(Named("Shop", "open"))
        root.host.moduleMembers.start({ told += root.lists[name] }) { assertEquals(listOf("open"), it["Shop"]) }
        assertEquals("nothing came late", 0, told.size)
        root.registerModule(Named("Linking", "openShop"))
        root.registerModule(Named("Linking", "openCart"))
        root.registerModule("Linking") { _, _ -> null }
        root.registerModule("Linking") { _, _ -> null }
        assertEquals(listOf(listOf("openShop"), listOf("openCart"), null), told)
        told.clear()
        name = "Share"
        root.registerModuleConstants("Share", mapOf("scheme" to "shop"))
        root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve(null) }
        root.host.unregisterModule("Share")
        assertEquals(listOf(listOf("scheme"), null, BUILTIN_MEMBERS["Share"]), told)
    }

    /** Runs [work] on another thread, and waits until the lock stops it. */
    private fun stopped(work: () -> Unit): Thread = Thread(work).apply {
        start()
        val end = System.nanoTime() + 5_000_000_000
        while (state != Thread.State.BLOCKED && System.nanoTime() < end) Thread.sleep(1)
        assertEquals(Thread.State.BLOCKED, state)
    }

    @Test
    fun nobodyReadsTheListsInTheMiddleOfARegistration() = root { root ->
        var seen: List<String>? = null
        lateinit var reader: Thread
        root.host.moduleMembers.change { lists ->
            lists.remove("Linking")
            reader = stopped { root.host.moduleMembers.start({}) { seen = it["Linking"] } }
            lists["Linking"] = listOf("openShop")
        }
        reader.join()
        assertEquals(listOf("openShop"), seen)
    }

    /** Handler and list wait together, and the page that started in between is told. */
    @Test
    fun aRegistrationOnAnotherThreadWaitsForAPageThatReadsTheLists() = root { root ->
        val registrations = listOf<Pair<String, () -> Unit>>(
            "Linking" to { root.registerModule("Linking") { _, _ -> null } },
            "Share" to { root.registerAsyncModule("Share") { _, _, resolve, _ -> resolve(null) } },
            "Haptics" to { root.registerModule(Named("Haptics", "buzz")) },
            "Clipboard" to { root.registerModuleConstants("Clipboard", mapOf("size" to 1)) },
        )
        for ((name, register) in registrations) {
            var told = 0
            lateinit var other: Thread
            root.host.moduleMembers.start({ told++ }) { lists ->
                other = stopped(register)
                assertEquals(name, BUILTIN_MEMBERS[name], lists[name])
                assertEquals(name, false, name in root.host.registeredModuleNames())
            }
            other.join()
            assertEquals(name, 1, told)
            assertEquals(name, true, name in root.host.registeredModuleNames())
        }
    }

    @Test
    fun eachRootNamesItsOwnModules() = root { first ->
        root { second ->
            first.registerModule(Named("Shop", "open"))
            second.registerModule(Named("Linking", "openShop"))
            assertEquals(listOf("open"), first.lists["Shop"])
            assertNull(second.lists["Shop"])
            assertEquals(6, first.lists["Linking"]?.size)
            assertEquals(listOf("openShop"), second.lists["Linking"])
        }
    }
}
