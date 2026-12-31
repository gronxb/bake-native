plugins {
    id("com.android.application")
}

// The baked fixture bundle in the APK's assets as bakenative/app/.
val bundleDir = providers.gradleProperty("bakenative.bundle")
    .map { file(it) }
    .orElse(rootDir.resolve("dist/android"))
val bundleAssets = layout.buildDirectory.dir("generated/bakenative-assets")
// The version build.ts publishes by default: packages/core's (-Pbakenative.version overrides).
val bakeNativeVersion = providers.gradleProperty("bakenative.version").orNull ?: run {
    (groovy.json.JsonSlurper().parse(rootDir.resolve("../../packages/core/package.json")) as Map<*, *>)["version"] as String
}
val copyBundle = tasks.register<Sync>("copyBakeNativeBundle") {
    val dir = bundleDir.get()
    doFirst { check(dir.resolve("app.hbc").isFile) { "${dir.resolve("app.hbc")} is missing: pnpm --filter @bake-native/android-runtime-aar-fixture build" } }
    from(dir) {
        include("app.hbc", "app.baked", "app.*.baked", "app.css", "manifest.json", "assets/**", "fonts/**")
        into("bakenative/app")
    }
    into(bundleAssets)
}

android {
    namespace = "com.bakenative.aarapp"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.bakenative.aarapp"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }

    sourceSets.getByName("main").assets.directories += bundleAssets.get().asFile.path
    sourceSets.getByName("main").kotlin.directories += rootDir.resolve(".bake/native/android/src/main/kotlin").path

    packaging {
        // libbakenative.so is loaded from the APK, page-aligned and uncompressed.
        jniLibs.useLegacyPackaging = false
    }
}

tasks.named("preBuild") { dependsOn(copyBundle) }

dependencies {
    // The whole runtime: BakeNativeView, the Kotlin host, and one libbakenative.so per ABI.
    implementation("com.bakenative:bakenative:$bakeNativeVersion")
    implementation("androidx.activity:activity:1.13.0")
}
