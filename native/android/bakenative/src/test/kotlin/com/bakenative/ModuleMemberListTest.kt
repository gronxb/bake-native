package com.bakenative

import android.os.Looper
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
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

    private val BakeNativeRootView.lists get() = host.moduleMembers.read { HashMap(it.lists) }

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

    /** The globals of a page that runs in this root. [onSet] stands for what JNI does with a value: it reads it. */
    private fun BakeNativeRootView.page(onSet: (String, Any) -> Unit = { _, _ -> }): HashMap<String, Any> {
        val globals = HashMap<String, Any>()
        host.moduleMembers.start(host::registeredModuleNames) { name, value ->
            onSet(name, value)
            globals[name] = value
        }
        return globals
    }

    private fun HashMap<String, Any>.of(global: String, module: String) = (getValue(global) as Map<*, *>)[module]

    @Test
    fun aRunningPageIsToldOnceForEachRegistration() = root { root ->
        val told = ArrayList<List<String>?>()
        var name = "Linking"
        root.registerModule(Named("Shop", "open"))
        val globals = root.page { global, value ->
            if (global == "__bnAllowedMethods") told += (value as Map<*, *>)[name] as List<String>?
        }
        assertEquals(listOf("open"), globals.of("__bnAllowedMethods", "Shop"))
        assertEquals("only the start", listOf(BUILTIN_MEMBERS["Linking"]), told)
        told.clear()
        root.registerModule(Named("Linking", "openShop"))
        root.registerModule(Named("Linking", "openCart"))
        root.registerModule("Linking") { _, _ -> null }
        root.registerModule("Linking") { _, _ -> null }
        assertEquals(listOf(listOf("openShop"), listOf("openCart"), null, null), told)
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
        root.host.moduleMembers.change { members ->
            members.lists.remove("Linking")
            reader = stopped { seen = root.page().of("__bnAllowedMethods", "Linking") as List<String>? }
            members.lists["Linking"] = listOf("openShop")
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
            lateinit var other: Thread
            val globals = HashMap<String, Any>()
            val names = {
                other = stopped(register)
                root.host.registeredModuleNames()
            }
            root.host.moduleMembers.start(names) { global, value -> globals[global] = value }
            assertEquals(name, BUILTIN_MEMBERS[name], globals.of("__bnAllowedMethods", name))
            other.join()
            assertEquals(name, true, name in root.host.registeredModuleNames())
            assertEquals("$name: only the main thread writes", BUILTIN_MEMBERS[name], globals.of("__bnAllowedMethods", name))
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(name, root.lists[name], globals.of("__bnAllowedMethods", name))
        }
    }

    private class Typed(private vararg val members: BakeNativeMember) : BakeNativeSpecModule("Shop") {
        override fun members() = members.toList()
    }

    private fun constant(name: String, value: () -> Any) = BakeNativeGenerated.constant(name, "string", value)

    /** What JavaScript knows of Shop: members, constants and constants that threw. */
    private fun shop(globals: HashMap<String, Any>) =
        listOf("__bnAllowedMethods", "__bnModuleConstants", "__bnFailedConstants").map { globals.of(it, "Shop") }

    @Test
    fun aModuleRegisteredAgainReplacesConstantsAndFailedOnesOfTheRunningPage() = root { root ->
        val none = emptyMap<String, Any?>()
        root.registerModule(Typed(constant("currency") { "USD" }))
        val globals = root.page()
        assertEquals(listOf(listOf("currency"), mapOf("currency" to "USD"), null), shop(globals))
        root.registerModule(Typed(constant("currency") { error("no currency") }))
        assertEquals(listOf(listOf("currency"), none, listOf("currency")), shop(globals))
        root.registerModule(Named("Shop", "open"))
        assertEquals(listOf(listOf("open"), none, null), shop(globals))
        root.registerModuleConstants("Shop", mapOf("open" to "always"))
        assertEquals(listOf(null, mapOf("open" to "always"), null), shop(globals))
        root.host.unregisterModule("Shop")
        assertEquals("the constants stay", listOf(null, mapOf("open" to "always"), null), shop(globals))
    }

    /** That handler threw the error of the constant. The new one knows nothing of it. */
    @Test
    fun aHandlerReplacesAConstantThatThrew() = root { root ->
        root.registerModule(Typed(constant("currency") { error("no currency") }))
        val globals = root.page()
        root.registerModule("Shop") { _, _ -> null }
        assertEquals(listOf(null, emptyMap<String, Any?>(), null), shop(globals))
    }

    /** A constant is an object of the app: reading it can wait for a thread that registers a module. */
    @Test
    fun noThreadWaitsWhileAConstantIsRead() = root { root ->
        val waited = LinkedHashMap<String, Boolean>()
        fun read(place: String) {
            val other = Thread { root.registerModule("Linking") { _, _ -> null } }.apply { start() }
            other.join(1_000)
            waited[place] = waited[place] == true || other.isAlive
        }
        val constants = object : AbstractMap<String, Any?>() {
            override val entries: Set<Map.Entry<String, Any?>> get() {
                read("registration")
                return mapOf("currency" to "USD").entries
            }
        }
        root.registerModuleConstants("Shop", constants)
        var place = "start"
        root.page { global, _ -> if (global == "__bnModuleConstants") read(place) }
        place = "later"
        root.registerModule(Named("Share", "send"))
        assertEquals(mapOf("registration" to false, "start" to false, "later" to false), waited)
    }

    /** An object of the app that registers a module each time it is read. The bound ends a loop that this could start. */
    private class Registering(private val register: () -> Unit) : AbstractList<Any?>() {
        var reads = 0
        override val size: Int get() {
            if (++reads < 50) register()
            return 1
        }
        override fun get(index: Int) = "s"
    }

    @Test
    fun aConstantThatRegistersAModuleIsReadOnlyWhenItIsRegistered() = root { root ->
        val list = Registering { root.registerModuleConstants("Shop", mapOf("open" to "always")) }
        val map = object : AbstractMap<String, Any?>() {
            var reads = 0
            override val entries: Set<Map.Entry<String, Any?>> get() {
                if (++reads < 50) root.registerModule("Linking") { _, _ -> null }
                return mapOf("deep" to listOf(mapOf("sizes" to list))).entries
            }
        }
        root.registerModuleConstants("Sizes", map)
        val read = listOf(list.reads, map.reads)
        assertEquals("both were read", true, read.all { it > 0 })
        var writes = 0
        // As JNI does, this reads every value.
        val globals = root.page { global, value -> if (global == "__bnModuleConstants") { writes++; value.toString() } }
        root.registerModule(Named("Share", "send"))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals("reads after the registration", read, listOf(list.reads, map.reads))
        assertEquals("the start and one registration", 2, writes)
        assertEquals(listOf(listOf("open"), mapOf("open" to "always"), null), shop(globals))
        assertEquals("{deep=[{sizes=[s]}]}", globals.of("__bnModuleConstants", "Sizes").toString())
    }

    @Test
    fun aConstantChangedAfterItsRegistrationKeepsItsValue() = root { root ->
        val prices = arrayListOf(1, 2)
        val constants = hashMapOf<String, Any?>("prices" to prices)
        root.registerModuleConstants("Shop", constants)
        prices += 3
        constants["open"] = "late"
        val globals = root.page()
        assertEquals(listOf(listOf("prices"), mapOf("prices" to listOf(1, 2)), null), shop(globals))
        assertEquals(listOf(1, 2), root.host.customModules.getValue("Shop")("prices", emptyList()))
        assertNull(root.host.customModules.getValue("Shop")("open", emptyList()))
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
