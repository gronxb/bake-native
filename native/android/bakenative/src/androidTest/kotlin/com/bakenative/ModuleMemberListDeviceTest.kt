package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * `__bnAllowedMethods` as JavaScript reads it: the members that a root names go through JNI into a real Hermes. Two
 * roots share a window, each smaller than it and not at its corner. Needs the JNI libraries.
 */
class ModuleMemberListDeviceTest {
    private class Named(name: String, private vararg val functions: String) : BakeNativeSpecModule(name) {
        override fun members() = functions.map { name -> BakeNativeGenerated.function(name, emptyList(), "string") { name } }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val roots = ArrayList<BakeNativeRootView>()
    private lateinit var activity: Activity
    private lateinit var window: FrameLayout

    @Before
    fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            window = FrameLayout(activity)
            activity.setContentView(window)
        }
    }

    @After
    fun close() = main {
        roots.forEach { it.destroy() }
        activity.finish()
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    /** Loads a page in a new root, which reports to the list that this returns. */
    private fun load(topDp: Int, page: String = PAGE, setUp: (BakeNativeRootView) -> Unit = {}): MutableList<String> {
        val heard = ArrayList<String>()
        main {
            val dp = activity.resources.displayMetrics.density
            val root = BakeNativeRootView(activity)
            roots += root
            val place = FrameLayout.LayoutParams((200 * dp).toInt(), (80 * dp).toInt())
            place.leftMargin = (24 * dp).toInt()
            place.topMargin = (topDp * dp).toInt()
            window.addView(root, place)
            setUp(root)
            root.registerModule("Notes") { _, args -> heard += args.first().toString(); null }
            root.loadBundle(null, page.toByteArray(), 200f, 80f)
            root.hydrate()
        }
        return heard
    }

    private fun rest() {
        SystemClock.sleep(400)
        instrumentation.waitForIdleSync()
    }

    @Test
    fun javaScriptReadsTheMembersOfTheBuiltinModules() {
        val heard = load(topDp = 120)
        rest()
        assertEquals(
            listOf(
                "Haptics impact,notification,selection",
                "Linking canOpenURL,getInitialURL,getInitialURLSync,openNotificationSettings,openSettings,openURL",
                "Shop no list",
                // A module that is only a handler names nothing.
                "Notes no list",
            ),
            main { heard.toList() },
        )
    }

    @Test
    fun javaScriptOfEachRootReadsTheMembersOfItsOwnModules() {
        val first = load(topDp = 120) { it.registerModule(Named("Shop", "open", "close")) }
        val second = load(topDp = 240) { it.registerModule(Named("Linking", "openShop")) }
        rest()
        val (ofFirst, ofSecond) = main { first.toList() to second.toList() }
        assertEquals("Shop close,open", ofFirst.getOrNull(2))
        assertEquals("Shop no list", ofSecond.getOrNull(2))
        assertEquals("Linking openShop", ofSecond.getOrNull(1))
    }

    private fun ask(root: BakeNativeRootView, name: String) = root.evalScript("tell('$name')")

    @Test
    fun aModuleRegisteredAfterTheStartChangesTheListOfItsRootAtOnce() {
        val heard = load(topDp = 120)
        val other = load(topDp = 240)
        rest()
        main {
            heard.clear()
            other.clear()
            val (root, second) = roots
            root.registerModule(Named("Linking", "openShop"))
            ask(root, "Linking")
            root.registerModule(Named("Linking", "openCart"))
            ask(root, "Linking")
            root.registerModule("Linking") { _, _ -> null }
            ask(root, "Linking")
            root.registerAsyncModule("Haptics") { _, _, resolve, _ -> resolve(null) }
            ask(root, "Haptics")
            ask(second, "Haptics")
        }
        rest()
        assertEquals(
            listOf("Linking openShop", "Linking openCart", "Linking no list", "Haptics no list"),
            main { heard.toList() },
        )
        assertEquals(listOf("Haptics impact,notification,selection"), main { other.toList() })
    }

    /** A new name waits for the next page: the page asks `__bnAllowedModules` first, and that stays. */
    @Test
    fun aNewNameAfterTheStartStaysUnknown() {
        val heard = load(topDp = 120)
        rest()
        main {
            heard.clear()
            val root = roots.single()
            root.registerModule(Named("Shop", "open"))
            root.evalScript("__bn.invokeModule('Notes', 'tell', ['Shop ' + __bnAllowedModules.includes('Shop')])")
        }
        rest()
        assertEquals(listOf("Shop false"), main { heard.toList() })
    }

    @Test
    fun aModuleRegisteredByACallOfTheStartingPageIsInItsListWhenTheCallReturns() {
        val heard = load(topDp = 120, page = "__bn.invokeModule('Late', 'register', []);" + PAGE) { root ->
            root.registerModule("Late") { _, _ -> root.registerModule(Named("Linking", "openShop")); null }
        }
        rest()
        assertEquals("Linking openShop", main { heard.toList() }.getOrNull(1))
    }

    @Test
    fun aModuleRegisteredOnAnotherThreadIsInTheListAfterTheNextTurn() {
        val heard = load(topDp = 120)
        rest()
        Thread { roots.single().registerModule("Linking") { _, _ -> null } }.apply { start() }.join()
        rest()
        main {
            heard.clear()
            ask(roots.single(), "Linking")
        }
        rest()
        assertEquals(listOf("Linking no list"), main { heard.toList() })
    }

    private class Typed(private vararg val members: BakeNativeMember) : BakeNativeSpecModule("Shop") {
        override fun members() = members.toList()
    }

    private fun constant(name: String, value: () -> Any) = BakeNativeGenerated.constant(name, "string", value)

    private fun function(name: String) = BakeNativeGenerated.function(name, emptyList(), "string") { name }

    /** What core's own registry gives an app for `currency` and `open` of Shop: at the start, then after each change. */
    private fun answers(setUp: (BakeNativeRootView) -> Unit, vararg changes: (BakeNativeRootView) -> Unit): List<List<String>> {
        val ask = "answer('currency'); answer('open');"
        val heard = load(topDp = 120, page = REGISTRY + ask + "__bn.commit();", setUp = setUp)
        rest()
        val all = arrayListOf(main { heard.toList() })
        for (change in changes) {
            main {
                heard.clear()
                change(roots.last())
                roots.last().evalScript(ask)
            }
            rest()
            all += main { heard.toList() }
        }
        return all
    }

    @Test
    fun aModuleRegisteredAgainReplacesConstantsAndMethodsForTheRegistry() {
        val got = answers(
            { it.registerModule(Typed(constant("currency") { "USD" })) },
            { it.registerModule(Typed(function("open"))) },
            { it.registerModule(Typed(function("currency"), constant("open") { "always" })) },
            { it.registerModule(Typed(constant("currency") { error("no currency") })) },
            { it.registerModule(Typed(constant("currency") { "EUR" })) },
        )
        assertEquals(
            listOf(
                listOf("currency true is USD", "open false E_UNKNOWN_FUNCTION"),
                listOf("currency false E_UNKNOWN_FUNCTION", "open true calls open"),
                listOf("currency true calls currency", "open true is always"),
                listOf("currency true throws", "open false E_UNKNOWN_FUNCTION"),
                listOf("currency true is EUR", "open false E_UNKNOWN_FUNCTION"),
            ),
            got,
        )
    }

    @Test
    fun constantsRegisteredAgainReplaceTheOldOnesForTheRegistry() {
        val got = answers(
            { it.registerModuleConstants("Shop", mapOf("currency" to "USD")) },
            { it.registerModuleConstants("Shop", mapOf("open" to "always")) },
        )
        assertEquals(
            listOf(
                listOf("currency true is USD", "open false E_UNKNOWN_FUNCTION"),
                listOf("currency false E_UNKNOWN_FUNCTION", "open true is always"),
            ),
            got,
        )
    }

    /** Like a synchronized list of the app, whose lock a thread holds while it registers a module. */
    @Test
    fun aConstantCanWaitForAThreadThatRegistersAModule() {
        val waited = ArrayList<Boolean>()
        load(topDp = 120) { root ->
            val sizes = object : AbstractList<String>() {
                override val size: Int get() {
                    val other = Thread { root.registerModule("Linking") { _, _ -> null } }.apply { start() }
                    other.join(2_000)
                    waited += other.isAlive
                    return 0
                }

                override fun get(index: Int) = ""
            }
            root.registerModuleConstants("Shop", mapOf("sizes" to sizes))
        }
        rest()
        val got = main { waited.toList() }
        assertEquals("the page read the constant", true, got.isNotEmpty())
        assertEquals("the other thread waited for the page", false, true in got)
    }

    /** The bound ends a loop that such an object could start. */
    @Test
    fun aConstantThatRegistersAModuleIsReadOnlyWhenItIsRegistered() {
        var reads = 0
        var registered = 0
        val got = answers(
            { root ->
                val sizes = object : AbstractList<String>() {
                    override val size: Int get() {
                        if (++reads < 50) root.registerModuleConstants("Shop", mapOf("open" to "always"))
                        return 1
                    }
                    override fun get(index: Int) = "s"
                }
                root.registerModuleConstants("Sizes", mapOf("deep" to listOf(mapOf("sizes" to sizes))))
                registered = reads
            },
            { it.registerModule("Linking") { _, _ -> null } },
        )
        val always = listOf("currency false E_UNKNOWN_FUNCTION", "open true is always")
        assertEquals(listOf(always, always), got)
        assertEquals("it was read", true, registered > 0)
        assertEquals("reads after the registration", registered, main { reads })
    }

    @Test
    fun aConstantChangedAfterItsRegistrationKeepsItsValue() {
        val open = arrayListOf("Monday")
        val got = answers(
            { it.registerModuleConstants("Shop", mapOf("open" to open)); open += "Tuesday" },
            { it.registerModule("Linking") { _, _ -> null } },
        )
        val monday = listOf("currency false E_UNKNOWN_FUNCTION", "open true is Monday")
        assertEquals(listOf(monday, monday), got)
    }

    private companion object {
        /** Core's own registry, as `@bake-native/core` has it. `answer` tells what an app gets for a member of Shop. */
        val REGISTRY: String by lazy {
            val source = InstrumentationRegistry.getInstrumentation().context.assets.open("native.js").bufferedReader().useLines { lines ->
                lines.filterNot { it.startsWith("import ") || it.startsWith("export {") }.joinToString("\n") { it.removePrefix("export ") }
            }
            """
            (function () {
            var recordRead = function () { return false; };
            $source
            globalThis.answer = function (member) {
              var shop = NativeModuleRegistry.get("Shop"), got;
              try { got = shop[member]; got = typeof got === "function" ? "calls " + got() : "is " + got; } catch (e) { got = e.code === "E_UNKNOWN_FUNCTION" ? e.code : "throws"; }
              __bn.invokeModule("Notes", "tell", [member + " " + hasNative("Shop." + member) + " " + got]);
            };
            })();
            """
        }

        val PAGE = """
            globalThis.tell = function (name) {
              var lists = globalThis.__bnAllowedMethods || {};
              var text = Array.isArray(lists[name]) ? lists[name].slice().sort().join() : "no list";
              __bn.invokeModule("Notes", "tell", [name + " " + text]);
            };
            ["Haptics", "Linking", "Shop", "Notes"].forEach(tell);
            __bn.commit();
        """.trimIndent()
    }
}
