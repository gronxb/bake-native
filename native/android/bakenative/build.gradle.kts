plugins {
    alias(libs.plugins.android.library)
    `maven-publish`
}

// The runtime AAR: one libbakenative.so per ABI (Hermes and the C++ runtime linked in) instead of the
// development libraries (libbakenative.so, libhermesvm.so, libc++_shared.so).
val runtimeAar = providers.gradleProperty("bakenative.runtimeAar").map { it.toBoolean() }.getOrElse(false)

android {
    namespace = "com.bakenative"
    compileSdk = 37
    buildFeatures { buildConfig = true }

    defaultConfig {
        minSdk = 28
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("boolean", "BAKENATIVE_RUNTIME_AAR", runtimeAar.toString())
        consumerProguardFiles("consumer-rules.pro")
        if (runtimeAar) consumerProguardFiles("runtime-consumer-rules.pro")
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
    }
    testOptions { unitTests.isReturnDefaultValues = true }
    // The font files and the Chromium record of DefaultFontWeightDeviceTest.
    sourceSets {
        getByName("androidTest").assets.directories +=
            listOf("../../../tests/e2e/parity5/fonts", "../../rust/crates/bake-text/corpus").map { file(it).path }
        // What only the parity5 test host asks for. No app gets it.
        if (!runtimeAar) getByName("main").kotlin.directories += file("src/parity/kotlin").path
        // ComposeBox, for the host tests and the device tests.
        for (tests in listOf("test", "androidTest")) getByName(tests).java.directories += file("src/sharedTest/java").path
        // FlatPaintCases, for the same two.
        for (tests in listOf("test", "androidTest")) getByName(tests).kotlin.directories += file("src/sharedTest/kotlin").path
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.jniLibs?.addStaticSourceDirectory(if (runtimeAar) "build/runtimeJniLibs" else "build/rustJniLibs")
        if (runtimeAar) variant.sources.assets?.addStaticSourceDirectory("build/runtimeNotices")
    }
}

dependencies {
    api("androidx.fragment:fragment:1.8.9")
    api("androidx.transition:transition:1.7.2")
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.profileinstaller)
    implementation(libs.zxing.core)
    implementation("com.squareup.okhttp3:okhttp:5.3.2")
    compileOnly(libs.androidx.annotation)
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation(libs.junit)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.json)
    // Only for tests of a Compose child. tools/check-android-dex.ts checks that the AAR does not name it.
    for (tests in listOf("testImplementation", "androidTestImplementation")) {
        add(tests, platform(libs.androidx.compose.bom))
        add(tests, libs.androidx.compose.ui)
        add(tests, libs.androidx.compose.foundation)
    }
}

// Robolectric keeps an Android framework in memory for each API level: about 550 MB in all, over Gradle's default of 512 MB.
tasks.withType<Test>().configureEach {
    maxHeapSize = "1g"
    // The highest heap in use, measured on 2026-12-25: 961 MB of 1 GB on main (484741c59), and 1,246 MB of 1,280 MB for
    // #827 merged with main (18ce8292c). Java keeps more when it has more room: that run held 905 MB strongly at its end.
    if (name == "testDebugUnitTest") maxHeapSize = "1280m"
    // AppThemeParentTest reads these: a changed theme runs the tests again.
    for (app in listOf("packages/create-bake-app/templates/base/android/app", "examples/android-brownfield/app")) {
        inputs.files(fileTree("../../../$app/src/main/res") { include("**/themes.xml") })
            .withPathSensitivity(PathSensitivity.RELATIVE)
    }
    // A failed test prints its message (expected and actual), not only its line.
    testLogging { exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

// The JVM's C2 compiler can leave out an allocation, and in one run it does and in the next it does not. So the tests
// that count bytes (*AllocationTest) run in a JVM of their own without C2, otherwise with the settings of the host tests.
val allocationTests = "*AllocationTest"
val testDebugAllocation = tasks.register<Test>("testDebugAllocation") {
    description = "Runs the host tests that count allocated bytes, without the C2 compiler."
    group = "verification"
    val host = tasks.named<Test>("testDebugUnitTest").get()
    testClassesDirs = host.testClassesDirs
    classpath = host.classpath
    workingDir = host.workingDir
    systemProperties(host.systemProperties)
    jvmArgs(host.jvmArgs.orEmpty() + "-XX:TieredStopAtLevel=1")
    jvmArgumentProviders.addAll(host.jvmArgumentProviders)
    filter.includeTestsMatching(allocationTests)
}
// They follow every run of the host tests, except when --tests picks some of these. In doubt they run.
val picksHostTests = Regex("""(^| )(:?bakenative:)?testDebugUnitTest( --(?!tests)\S+)* --tests[ =]""")
    .containsMatchIn(gradle.startParameter.taskNames.joinToString(" "))
tasks.withType<Test>().configureEach {
    if (name != "testDebugAllocation") filter.excludeTestsMatching(allocationTests)
    if (name == "testDebugUnitTest" && !picksHostTests) finalizedBy(testDebugAllocation)
}

android { publishing { singleVariant("release") } }
publishing {
    publications {
        register<MavenPublication>("release") {
            groupId = "com.bakenative"
            artifactId = "bakenative"
            version = providers.gradleProperty("bakenative.version").getOrElse("0.0.0-dev")
            afterEvaluate { from(components["release"]) }
        }
    }
    repositories {
        maven {
            name = "bakenative"
            url = uri(providers.gradleProperty("bakenative.maven").getOrElse(rootDir.resolve("../../build/maven").path))
        }
    }
}

if (runtimeAar) {
    android { defaultConfig { aarMetadata { minCompileSdk = 35 } } }
    kotlin {
        coreLibrariesVersion = "2.0.21"
        compilerOptions {
            languageVersion.set(org.jetbrains.kotlin.gradle.dsl.KotlinVersion.KOTLIN_2_0)
            apiVersion.set(org.jetbrains.kotlin.gradle.dsl.KotlinVersion.KOTLIN_2_0)
        }
    }
}

// PROBE, never merge: the live heap of the host tests, class by class. tools/ci-gradle-tests.ts prints the file.
class HeapProbe(private val file: java.io.File) : TestListener {
    private val jcmd = System.getProperty("java.home") + "/bin/jcmd"
    private var last = 0L
    private var shown = 0L

    private fun run(vararg args: String): List<String> {
        val process = ProcessBuilder(jcmd, *args).redirectErrorStream(true).start()
        return process.inputStream.bufferedReader().readLines().also { process.waitFor() }
    }

    private fun note(line: String) = file.appendText(line + "\n")

    /** The histogram counts live objects only: it collects the garbage first. */
    private fun sample(): String {
        if (System.currentTimeMillis() - last < 5000) return ""
        val pid = run("-l").firstOrNull { "Gradle Test Executor" in it }?.substringBefore(' ') ?: return "no test JVM"
        val rows = run(pid, "GC.class_histogram")
        last = System.currentTimeMillis()
        val total = rows.lastOrNull { it.trim().startsWith("Total") }?.trim()?.split(Regex("\\s+")) ?: return "no histogram"
        val mb = total[2].toLong() / 1048576
        if (mb < shown + 60) return "live $mb MB"
        shown = mb
        return "live $mb MB, largest classes:\n" + rows.take(33).joinToString("\n")
    }

    override fun beforeSuite(suite: TestDescriptor) {
        if (suite.className != null) note("START ${suite.className}")
    }

    override fun afterSuite(suite: TestDescriptor, result: TestResult) {
        if (suite.className == null) return
        val late = System.currentTimeMillis() - result.endTime
        val live = runCatching { sample() }.getOrElse { "no sample: $it" }
        note("END ${suite.className} ${result.testCount} tests ${result.failedTestCount} red, heard $late ms late $live")
    }

    override fun beforeTest(test: TestDescriptor) = Unit
    override fun afterTest(test: TestDescriptor, result: TestResult) = Unit
}
tasks.named<Test>("testDebugUnitTest") {
    val file = layout.buildDirectory.file("heap-probe.log").get().asFile
    doFirst { file.parentFile.mkdirs(); file.writeText("") }
    addTestListener(HeapProbe(file))
}
