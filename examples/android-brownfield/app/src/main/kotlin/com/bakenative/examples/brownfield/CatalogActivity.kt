package com.bakenative.examples.brownfield

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.Menu
import android.view.MenuItem
import java.io.File
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/** App-wide Material 3 theme for the current night mode, in the system's dynamic colors from Android 12. */
@Composable
fun BrownfieldTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val dark = isSystemInDarkTheme()
    val colors = when {
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S -> if (dark) darkColorScheme() else lightColorScheme()
        dark -> dynamicDarkColorScheme(context)
        else -> dynamicLightColorScheme(context)
    }
    MaterialTheme(colorScheme = colors) { Surface(Modifier.fillMaxSize(), content = content) }
}

@Composable
fun SectionHeader(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier
            .padding(start = 16.dp, top = 24.dp, bottom = 8.dp)
            .semantics { heading() },
    )
}

enum class HomeTab(val key: String, val label: String) {
    EXAMPLES("examples", "Examples"),
    REACT("react", "React"),
    OCTANE("octane", "Octane"),
    NATIVE_MODULES("native-modules", "Modules");

    val renderer: Renderer?
        get() = when (this) {
            REACT -> Renderer.REACT
            OCTANE -> Renderer.OCTANE
            EXAMPLES, NATIVE_MODULES -> null
        }

    companion object {
        fun fromKey(raw: String?): HomeTab = when (raw?.trim()?.lowercase()) {
            "react" -> REACT
            "octane" -> OCTANE
            "native-modules", "nativemodules" -> NATIVE_MODULES
            else -> EXAMPLES
        }
    }
}

private data class NativeModuleItem(
    val slug: String,
    val title: String,
    val subtitle: String,
)

private data class NativeModuleGroup(
    val header: String,
    val items: List<NativeModuleItem>,
)

private val NATIVE_MODULE_GROUPS = listOf(
    NativeModuleGroup(
        header = "Verify all 19 first-party modules",
        items = listOf(
            NativeModuleItem(
                slug = "all",
                title = "Run all 19 modules",
                subtitle = "Execute the full first-party module verification suite",
            ),
        ),
    ),
    NativeModuleGroup(
        header = "System (7)",
        items = listOf(
            NativeModuleItem("app-info", "AppInfo", "App version, bundle ID, platform, and device info"),
            NativeModuleItem("clipboard", "Clipboard", "Copy and paste text via the system pasteboard"),
            NativeModuleItem("haptics", "Haptics", "Impact, notification, and selection tactile feedback"),
            NativeModuleItem("linking", "Linking", "Open URLs, check schemes, and handle deep links"),
            NativeModuleItem("share", "Share", "Present the native system share sheet"),
            NativeModuleItem("store-review", "StoreReview", "Request an in-app Play Store rating prompt"),
            NativeModuleItem("secure-storage", "SecureStorage", "Store and read secrets in the Android Keystore"),
        ),
    ),
    NativeModuleGroup(
        header = "Behavior Primitives (4)",
        items = listOf(
            NativeModuleItem("permissions", "Permissions", "Query and request runtime OS permissions"),
            NativeModuleItem("activity-result", "ActivityResult", "Pick photos, files, and documents from the OS"),
            NativeModuleItem("file-system", "FileSystem", "Read, write, list, and manage sandboxed files"),
            NativeModuleItem("lifecycle", "Lifecycle", "Observe app foreground, background, and memory events"),
        ),
    ),
    NativeModuleGroup(
        header = "Device & Hardware (6)",
        items = listOf(
            NativeModuleItem("biometrics", "Biometrics", "Authenticate with biometric or device credential"),
            NativeModuleItem("network", "Network", "Inspect connectivity type and online status"),
            NativeModuleItem("notifications", "Notifications", "Schedule and manage local user notifications"),
            NativeModuleItem("location", "Location", "Read current coordinates and permission state"),
            NativeModuleItem("audio", "Audio", "Configure audio focus, playback, and recording"),
            NativeModuleItem("screen-utils", "ScreenUtils", "Brightness, orientation lock, and keep-awake controls"),
        ),
    ),
    NativeModuleGroup(
        header = "Storage & Security (2)",
        items = listOf(
            NativeModuleItem("crypto", "Crypto", "Random bytes, SHA hashes, HMAC, and AES-GCM"),
            NativeModuleItem("sqlite", "Sqlite", "Open SQLite databases and run SQL statements"),
        ),
    ),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogTabs(selected: HomeTab, onSelect: (HomeTab) -> Unit) {
    SingleChoiceSegmentedButtonRow(
        Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 8.dp),
    ) {
        val tabs = listOf(HomeTab.EXAMPLES, HomeTab.NATIVE_MODULES)
        tabs.forEachIndexed { i, t ->
            SegmentedButton(
                selected = t == selected,
                onClick = { onSelect(t) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = tabs.size),
                modifier = Modifier.testTag("tab-${t.key}"),
            ) {
                Text(t.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun CatalogItem(title: String, subtitle: String, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = { Text(subtitle, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        modifier = Modifier.clickable(onClick = onClick),
    )
    HorizontalDivider()
}

/**
 * Signal Engine Brownfield catalog grouped by interest, example and renderer.
 * Loads `react/examples.json` and `octane/examples.json`, launches whole screens in
 * `ExampleActivity` (`BakeNativeRootView`), opens embedded native demos (`OrderActivity` and
 * `HomeActivity`) plus the optional BakeNative Navigation gallery, and exposes the
 * Native Modules verification suite.
 */
class CatalogActivity : ComponentActivity() {
    private fun galleryEntry() = Renderer.entries.firstNotNullOfOrNull { renderer ->
        BrownfieldApp.embedded(this, renderer).firstOrNull { it.gallery }
    }

    private var tabState by mutableStateOf(selectedTab)

    @OptIn(ExperimentalComposeUiApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = "Brownfield"
        val testBundles = getExternalFilesDir("e2e")
            ?.listFiles()
            ?.filter { File(it, "app.hbc").isFile }
            ?.map { it.name }
            ?.sorted()
            .orEmpty()
        handleLaunchIntent(intent)
        setContent {
            BrownfieldTheme {
                val tab = tabState
                val renderer = tab.renderer
                val catalog = remember { BrownfieldApp.catalog(this@CatalogActivity) }
                val categories = remember { catalog.sortedBy { it.categoryOrder }.groupBy { it.category } }
                var category by rememberSaveable(tab) { mutableStateOf<String?>(null) }
                var group by rememberSaveable(tab) { mutableStateOf<String?>(null) }
                val entries = categories[category].orEmpty()
                val groups = entries.groupBy { it.group }
                val choices = groups[group].orEmpty()
                val root = category == null
                fun back() {
                    if (group != null) group = null else category = null
                }
                BackHandler(enabled = !root) { back() }
                val nativeModulesTarget = remember {
                    BrownfieldApp.nativeModulesEntry(this@CatalogActivity)
                }

                LazyColumn(
                    modifier = Modifier.semantics { testTagsAsResourceId = true },
                    contentPadding = WindowInsets.navigationBars.asPaddingValues(),
                ) {
                    if (root && renderer == null) {
                        item(key = "catalog-tabs") {
                            CatalogTabs(tab) {
                                tabState = it
                                selectedTab = it
                            }
                        }
                    } else if (!root) {
                        item(key = "back") {
                            TextButton(onClick = { back() }) { Text("‹ " + if (group == null) "Examples" else category.orEmpty()) }
                            SectionHeader(choices.firstOrNull()?.title ?: category.orEmpty())
                        }
                    }
                    if (tab == HomeTab.NATIVE_MODULES) {
                        if (nativeModulesTarget == null) {
                            item(key = "nm-missing") {
                                ListItem(
                                    headlineContent = { Text("Native Modules bundle not built") },
                                    supportingContent = { Text("Run: node examples/android-brownfield/make.ts --bundles-only") },
                                )
                                HorizontalDivider()
                            }
                        }
                        NATIVE_MODULE_GROUPS.forEach { group ->
                            item(key = "nm-header-${group.header}") {
                                SectionHeader(group.header)
                            }
                            items(group.items, key = { "nm-${it.slug}" }) { item ->
                                val propsJson = remember(item.slug) {
                                    JSONObject().put("module", item.slug).toString()
                                }
                                ListItem(
                                    headlineContent = { Text(item.title) },
                                    supportingContent = { Text(item.subtitle) },
                                    modifier = Modifier
                                        .testTag("nm-${item.slug}")
                                        .clickable(enabled = nativeModulesTarget != null) {
                                            nativeModulesTarget?.let { target ->
                                                launchWithOptions(
                                                    ExampleActivity.intent(this@CatalogActivity, target, propsJson),
                                                )
                                            }
                                        },
                                )
                                HorizontalDivider()
                            }
                        }
                    } else {
                        if (root && renderer == null) {
                            item { SectionHeader("Browse by interest") }
                            items(categories.keys.toList(), key = { "category/$it" }) { name ->
                                val examples = categories.getValue(name).distinctBy { it.group }
                                CatalogItem(name, examples.joinToString(" · ") { it.title }) { category = name }
                            }
                        } else if (renderer == null && group == null) {
                            items(groups.values.toList(), key = { it.first().group }) { variants ->
                                val example = variants.first()
                                val subtitle = if (variants.size == 1) example.subtitle
                                    else variants.joinToString(" · ") { it.renderer.label }
                                CatalogItem(example.title, subtitle) {
                                    if (variants.size == 1) openExample(example) else group = example.group
                                }
                            }
                            entries.firstOrNull { it.gallery }?.let { gallery ->
                                item(key = "gallery") {
                                    CatalogItem("BakeNative Navigation", "Open a photo library with native zoom") {
                                        launchWithOptions(ExampleActivity.galleryIntent(this@CatalogActivity, gallery, "gallery"))
                                    }
                                }
                            }
                        } else {
                            // First-frame benchmarks explicitly launch a flat renderer list.
                            val rows = if (renderer != null) catalog.filter { it.renderer == renderer } else choices
                            items(rows, key = { it.ref }) { e ->
                                CatalogItem(if (renderer != null) e.title else e.renderer.label, e.subtitle) { openExample(e) }
                            }
                            // Each renderer tab lists the photo library too (a native host demo of
                            // neither renderer), as on iOS.
                            if (renderer != null) catalog.firstOrNull { it.gallery }?.let { gallery ->
                                item(key = "gallery") {
                                    CatalogItem("BakeNative Navigation", "Open a photo library with native zoom") {
                                        launchWithOptions(ExampleActivity.galleryIntent(this@CatalogActivity, gallery, "gallery"))
                                    }
                                }
                            }
                        }
                        if (root && testBundles.isNotEmpty()) {
                            item(key = "test-bundles-header") {
                                SectionHeader("Test bundles")
                            }
                            items(testBundles, key = { "e2e/$it" }) { dir ->
                                ListItem(
                                    headlineContent = { Text("Test: $dir") },
                                    modifier = Modifier.clickable {
                                        val ex = Example(name = dir, title = "Test: $dir", subtitle = "")
                                        launchWithOptions(
                                            ExampleActivity.intent(this@CatalogActivity, ex)
                                                .putExtra(ExampleActivity.EXTRA_BUNDLE, "e2e/$dir"),
                                        )
                                    },
                                )
                                HorizontalDivider()
                            }
                        }
                        if (catalog.isEmpty()) {
                            item { SectionHeader("No bundles found. Run node examples/android-brownfield/make.ts --bundles-only") }
                        }
                    }
                }
            }
        }
    }

    private fun openExample(e: Example) {
        val target = when {
            e.section == "embedded" -> embeddedIntent(e) ?: return
            e.screenPresets.isNotEmpty() -> ScreenLauncherActivity.intent(this, e)
            else -> ExampleActivity.intent(this, e)
        }
        launchWithOptions(target)
    }

    override fun onCreateOptionsMenu(menu: Menu): Boolean {
        menu.add(0, MENU_SETTINGS, 0, "Settings").setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        return true
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == MENU_SETTINGS) {
            startActivity(Intent(this, SettingsActivity::class.java))
            return true
        }
        return super.onOptionsItemSelected(item)
    }

    private fun embeddedIntent(e: Example): Intent? {
        val target = when (e.name) {
            "order" -> OrderActivity::class.java
            "home" -> HomeActivity::class.java
            "offset-card" -> OffsetCardActivity::class.java
            else -> return null
        }
        return Intent(this, target)
            .putExtra(ExampleActivity.EXTRA_NAME, e.name)
            .putExtra(ExampleActivity.EXTRA_BUNDLE, e.bundle)
            .putExtra(ExampleActivity.EXTRA_BUNDLE_ASSET, e.assetDir)
            .putExtra(ExampleActivity.EXTRA_RENDERER, e.renderer.folder)
            .putExtra(ExampleActivity.EXTRA_TITLE, e.title)
    }

    private fun launchWithOptions(target: Intent, tapNs: Long = SystemClock.elapsedRealtimeNanos()) {
        target.putExtra(OpenProbe.EXTRA_TAP_NS, tapNs)
        if (BrownfieldApp.noTransitions) {
            target.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION)
        }
        startActivity(target)
    }

    private fun handleLaunchIntent(intent: Intent) {
        RelayMessagingService.launcherTap(this, intent)?.let {
            startActivity(it)
            return
        }
        if (intent.getBooleanExtra("clearFrames", false) || intent.getStringExtra("BakeE2EClearFrames") == "1") {
            File(cacheDir, "bakenative/frames").deleteRecursively()
        }
        if (intent.getBooleanExtra("clearLaunchScreen", false) || intent.getStringExtra("BakeE2EClearScreen") == "1") {
            getSharedPreferences("bakenative.kv.default", MODE_PRIVATE).edit().clear().commit()
            getSharedPreferences("bakenative.screen_group", MODE_PRIVATE).edit().clear().commit()
        }
        if (intent.getStringExtra("BakeE2ENoTransitions") == "1") {
            BrownfieldApp.noTransitions = true
        }
        if (intent.getStringExtra("BakeE2ENoPrewarm") == "1") {
            BrownfieldApp.noPrewarm = true
        }
        intent.getStringExtra("BakeE2ETab")?.let {
            val next = HomeTab.fromKey(it)
            selectedTab = next
            tabState = next
        }
        val deepLink = intent.data
        if (intent.action == Intent.ACTION_VIEW && deepLink != null && deepLink.scheme == "bakebrownfield" && deepLink.host == "screen") {
            val segs = deepLink.pathSegments
            val (ref, launchScreen) = when {
                segs.size >= 3 -> "${segs[0]}/${segs[1]}" to "/" + segs.drop(2).joinToString("/")
                segs.size == 2 -> segs[0] to "/" + segs[1]
                segs.size == 1 -> segs[0] to null
                else -> return
            }
            val row = BrownfieldApp.find(this, ref) ?: return
            val paramsObj = JSONObject()
            var holdHydration: String? = null
            for (k in deepLink.queryParameterNames) {
                val v = deepLink.getQueryParameter(k) ?: continue
                if (k == "holdHydration") {
                    if (v == "1" || v.equals("true", ignoreCase = true) || v.equals("manual", ignoreCase = true)) {
                        holdHydration = "manual"
                    }
                } else if (k.isNotEmpty()) {
                    paramsObj.put(k, v)
                }
            }
            val target = ExampleActivity.intent(this, row)
            if (!launchScreen.isNullOrBlank()) target.putExtra(ExampleActivity.EXTRA_SCREEN, launchScreen)
            if (paramsObj.length() > 0) target.putExtra(ExampleActivity.EXTRA_SCREEN_PARAMS, paramsObj.toString())
            if (holdHydration != null) target.putExtra(ExampleActivity.EXTRA_HYDRATION, holdHydration)
            launchWithOptions(target)
            return
        }
        val openName = intent.getStringExtra("open")
        val bundleRelDir = intent.getStringExtra(ExampleActivity.EXTRA_BUNDLE)
        if (openName == null && bundleRelDir == null) return

        val row = when {
            openName == "gallery" -> galleryEntry() ?: return
            openName != null -> BrownfieldApp.find(this, openName)
                ?: Example(name = openName.substringAfterLast('/'), title = openName, subtitle = "")
            else -> Example(
                name = bundleRelDir!!.substringAfterLast('/'),
                title = bundleRelDir.substringAfterLast('/'),
                subtitle = "",
                bundle = bundleRelDir,
            )
        }
        val tapNs = SystemClock.elapsedRealtimeNanos()
        if (bundleRelDir == null && intent.getStringExtra("window") == "fitted") {
            launchWithOptions(FittedWindowActivity.intent(this, row), tapNs)
            return
        }
        if (bundleRelDir == null && openName == "gallery") {
            val target = ExampleActivity.galleryIntent(this, row, "gallery")
            if (intent.getBooleanExtra(FrameProbe.EXTRA, false)) target.putExtra(FrameProbe.EXTRA, true)
            launchWithOptions(target, tapNs)
            return
        }
        if (bundleRelDir == null && row.section == "embedded") {
            embeddedIntent(row)?.let { target ->
                if (intent.getBooleanExtra(FrameProbe.EXTRA, false)) target.putExtra(FrameProbe.EXTRA, true)
                launchWithOptions(target, tapNs)
            }
            return
        }
        val moduleSlug = intent.getStringExtra("BakeModule") ?: intent.getStringExtra("BakeE2EModule")
        // Root props a test gives the example (`--es BakeE2EProps <percent-encoded JSON object>`).
        val initialProps = intent.getStringExtra("BakeE2EProps")
            ?.let { runCatching { JSONObject(android.net.Uri.decode(it)) }.getOrNull() }
            ?: JSONObject()
        moduleSlug?.takeIf { it.isNotBlank() }?.let { initialProps.put("module", it) }
        val initialPropsJson = initialProps.takeIf { it.length() > 0 }?.toString()
        val target = ExampleActivity.intent(this, row, initialPropsJson)
        if (bundleRelDir != null) {
            target.putExtra(ExampleActivity.EXTRA_BUNDLE, bundleRelDir)
        }
        if (intent.getStringExtra("window") == "plain") target.putExtra(ExampleActivity.EXTRA_PLAIN, true)
        if (intent.getBooleanExtra(FrameProbe.EXTRA, false)) {
            target.putExtra(FrameProbe.EXTRA, true)
        }
        if (intent.hasExtra("BakePerfMonitor")) {
            target.putExtra("BakePerfMonitor", intent.getBooleanExtra("BakePerfMonitor", false))
        }
        val launchScreen = intent.getStringExtra(ExampleActivity.EXTRA_SCREEN)
            ?: intent.getStringExtra("BakeE2EScreen")
        if (!launchScreen.isNullOrBlank()) {
            target.putExtra(ExampleActivity.EXTRA_SCREEN, launchScreen)
        }
        val launchScreenParams = intent.getStringExtra(ExampleActivity.EXTRA_SCREEN_PARAMS)
            ?: intent.getStringExtra("BakeE2EScreenParams")
            ?: intent.getStringExtra("BakeE2EScreenParamsEncoded")?.let { android.net.Uri.decode(it) }
        if (!launchScreenParams.isNullOrBlank()) {
            target.putExtra(ExampleActivity.EXTRA_SCREEN_PARAMS, launchScreenParams)
        }
        val hydration = intent.getStringExtra(ExampleActivity.EXTRA_HYDRATION)
            ?: intent.getStringExtra("BakeHydration")
        if (!hydration.isNullOrBlank()) {
            target.putExtra(ExampleActivity.EXTRA_HYDRATION, hydration)
        }
        val allowHttpPrefetch = intent.getStringExtra(ExampleActivity.EXTRA_ALLOW_HTTP_PREFETCH)
            ?: intent.getStringExtra("BakeAllowHttpPrefetch")
        if (allowHttpPrefetch == "1" || allowHttpPrefetch.equals("true", ignoreCase = true) ||
            intent.getBooleanExtra(ExampleActivity.EXTRA_ALLOW_HTTP_PREFETCH, false)
        ) {
            target.putExtra(ExampleActivity.EXTRA_ALLOW_HTTP_PREFETCH, true)
        }
        val fontScale = intent.getStringExtra(ExampleActivity.EXTRA_FONT_SCALE)
            ?: intent.getStringExtra("BakeE2EFontScale")
        if (!fontScale.isNullOrBlank()) {
            target.putExtra(ExampleActivity.EXTRA_FONT_SCALE, fontScale)
        }
        launchWithOptions(target, tapNs)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLaunchIntent(intent)
    }

    companion object {
        private const val MENU_SETTINGS = 1
        private var selectedTab: HomeTab = HomeTab.EXAMPLES
    }
}
