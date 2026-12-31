import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
}

// The baked bundle (`pnpm build:android` in the project root: dist/android) goes into the APK's
// assets as bakenative/app/{app.hbc, app.baked, app.css, manifest.json} with its images (assets/) and
// @font-face files (fonts/) and third-party notices (THIRD_PARTY_NOTICES.txt / .json).
val bundleDir = rootDir.resolve("../dist/android")
val nativeAppDir = bundleDir.resolve("native-app")
val registryDir = rootDir.resolve("../.bake/native/android/greenfield")
val appBranding = Properties().apply {
    providers.fileContents(layout.projectDirectory.file(nativeAppDir.resolve("app.properties").canonicalPath))
        .asText.orNull?.reader()?.use { load(it) }
}
val bundleAssets = layout.buildDirectory.dir("generated/bakenative-assets")
// The app's minSdk: android.minSdk in bake.config.ts, which `pnpm build:android` writes to
// ../.bake/native/android/min-sdk (28, the BakeNative host's minimum, before the first build).
val bakeMinSdk = providers.fileContents(layout.projectDirectory.file(rootDir.resolve("../.bake/native/android/min-sdk").canonicalPath))
    .asText.map { it.trim().toInt() }.getOrElse(28)
// Gradle skips Sync actions when the bundle directory is absent or empty.
val checkBundle = tasks.register("checkBakeNativeBundle") {
    // Local values, not the script's: the configuration cache cannot store a reference to the
    // build script object.
    val hbc = bundleDir.resolve("app.hbc")
    doLast {
        check(hbc.isFile) { "$hbc is missing: run `pnpm build:android` in the project root" }
    }
}
val copyBundle = tasks.register<Sync>("copyBakeNativeBundle") {
    dependsOn(checkBundle)
    from(bundleDir) {
        include("app.hbc", "chunks/**/*.hbc", "*.baked", "frames/**/*.baked", "app.css", "manifest.json", "assets/**", "fonts/**", "THIRD_PARTY_NOTICES.*")
        into("bakenative/app")
    }
    into(bundleAssets)
}

android {
    namespace = "__APP_ID__"
    compileSdk = 37

    defaultConfig {
        applicationId = appBranding.getProperty("appId", "__APP_ID__")
        manifestPlaceholders["bakeNativeName"] = appBranding.getProperty("name", "__TITLE__")
        manifestPlaceholders["bakeNativeIcon"] = appBranding.getProperty("icon", "@android:mipmap/sym_def_app_icon")
        manifestPlaceholders["bakeNativeTheme"] = appBranding.getProperty("theme", "@style/Theme.App")
        minSdk = bakeMinSdk
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        // The ABIs libbakenative.so and Hermes were built for (build-rust.sh BAKE_ANDROID_ABIS): arm64-v8a
        // (devices, Apple Silicon emulators) unless -Pbakenative.abis=x86_64 (an x86_64 emulator).
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
    }

    sourceSets.getByName("main").res.directories += nativeAppDir.resolve("res").path
    sourceSets.getByName("main").kotlin.directories += registryDir.canonicalPath
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("sources.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { dir ->
            sourceSets.getByName("main").kotlin.directories += dir
        }
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("jni-libs.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { dir ->
            sourceSets.getByName("main").jniLibs.directories += dir
        }
    sourceSets.getByName("main").assets.directories += bundleAssets.get().asFile.path

    // Only an explicit local release run may fall back to the debug key.
    buildTypes.getByName("release") {
        if (providers.gradleProperty("bakenative.run").orNull == "true" && signingConfig == null) {
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    packaging {
        // Hermes and the core are loaded from the APK, page-aligned and uncompressed.
        jniLibs.useLegacyPackaging = false
    }
}

val permissions = nativeAppDir.resolve("AndroidManifest.xml")
if (permissions.isFile) {
    androidComponents.onVariants { variant ->
        variant.sources.manifests.addStaticManifestFile(permissions.absolutePath)
    }
}

tasks.named("preBuild") { dependsOn(copyBundle) }

dependencies {
    providers.fileContents(layout.projectDirectory.file(registryDir.resolve("maven.txt").canonicalPath))
        .asText.orNull?.lineSequence()?.map { it.trim() }?.filter { it.isNotEmpty() }?.forEach { coord ->
            implementation(coord)
        }
    if (findProject(":bakenative") != null) {
        implementation(project(":bakenative"))
    } else {
        val version = providers.gradleProperty("bakenative.version")
            .orElse(providers.environmentVariable("BAKE_ANDROID_VERSION")).getOrElse("__BAKENATIVE_VERSION__")
        implementation("com.bakenative:bakenative:$version")
    }
}
