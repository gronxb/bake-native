plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    id("com.google.gms.google-services") version "4.4.4" apply false
}

val relayPush = providers.gradleProperty("codexRelayPush").orNull == "true"
if (relayPush) apply(plugin = "com.google.gms.google-services")

// Measurement APK provenance, independent of the shared JavaScript bundle's build.json.
val scrollRevision = providers.exec { commandLine("git", "rev-parse", "HEAD") }.standardOutput.asText.get().trim()
require(providers.exec { commandLine("git", "status", "--porcelain") }.standardOutput.asText.get().isBlank())

// The home's tabs, one asset folder each (examples/brownfield-catalog.ts RENDERER,
// tools/check-brownfield.ts): make.ts builds each tab's bundles into build/<folder>/ (<name>/,
// examples.json, build.json), and they go into the APK's assets as <folder>/.
val rendererFolders = listOf("react", "octane")
val bundleAssets = layout.buildDirectory.dir("generated/bundle-assets")
val copyBundles = tasks.register<Sync>("copyBundles") {
    for (folder in rendererFolders) {
        val source = providers.gradleProperty("brownfield.$folder.assets").map { file(it) }
            .orElse(projectDir.resolve("../build/$folder")).get()
        if (source.isDirectory) {
            from(source) { into(folder) }
        }
    }
    into(bundleAssets)
}
val registryViewModules = listOf("enriched-markdown", "arrangement-view")
val registryViewSources = layout.buildDirectory.dir("generated/registry-views")
val copyRegistryViews = tasks.register<Sync>("copyRegistryViews") {
    for (module in registryViewModules) {
        from(projectDir.resolve("../../../registry/modules/$module")) {
            include("**/*.kt")
            exclude("**/*Test.kt")
            into(module)
        }
    }
    into(registryViewSources)
}
val bakeNativeAbis = providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
    .split(',').map { it.trim() }.filter { it.isNotEmpty() }

android {
    namespace = "com.bakenative.examples.brownfield"
    compileSdk = 37

    defaultConfig {
        // The iOS app's bundle id (examples/ios-brownfield/project.yml; examples/brownfield-catalog.ts APP).
        applicationId = "com.bakenative.examples.brownfield"
        if (relayPush) applicationId = "com.gronstudio.codexrelay"
        // Private measurement builds. Same code and assets for base, control and plant.
        val arm = providers.environmentVariable("BAKE_BENCH_ID").get()
        require(arm in listOf("base", "control", "plant", "head"))
        applicationIdSuffix = ".$arm"
        manifestPlaceholders["scrollRevision"] = scrollRevision
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        ndk { abiFilters += bakeNativeAbis }
    }

    buildFeatures { compose = true }
    sourceSets.getByName("main").assets.directories += bundleAssets.get().asFile.path
    sourceSets.getByName("main").kotlin.directories += registryViewSources.get().asFile.path
    sourceSets.getByName("main").kotlin.srcDir("../build/registry")
    val diagnostics = "../../../packages/create-bake-app/templates/base/android/app/src/debug/kotlin"
    sourceSets.getByName("debug").kotlin.directories += "$diagnostics/monitor"
    sourceSets.getByName("testDebug").kotlin.directories += "$diagnostics/gestures"

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // An example: the debug key keeps the release APK installable.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    packaging {
        jniLibs.useLegacyPackaging = false
        jniLibs.pickFirsts += "**/libc++_shared.so"
    }
}

tasks.named("preBuild") { dependsOn(copyBundles, copyRegistryViews) }

dependencies {
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    implementation(project(":bakenative"))
    implementation("androidx.window:window:1.5.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.google.android.play:review:2.0.2")
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.ui)
}
