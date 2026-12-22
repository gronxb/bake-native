plugins {
    alias(libs.plugins.android.application)
}

// Registry views ship their Robolectric tests alongside the implementation.
val registryViewSources = layout.buildDirectory.dir("generated/registry-views")
val copyRegistryViews = tasks.register<Sync>("copyRegistryViews") {
    from("../../../registry/modules/enriched-markdown")
    include("**/*.kt")
    exclude("**/*Test.kt", "**/tests/**")
    into(registryViewSources)
}

android {
    namespace = "com.bakenative.demo"
    compileSdk = 37

    defaultConfig {
        applicationId = providers.gradleProperty("bench514.id").getOrElse("com.bakenative.demo")
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
    }

    buildTypes {
        release {
            isDebuggable = true
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    packaging {
        jniLibs.useLegacyPackaging = true
    }

    sourceSets.getByName("main").assets.srcDir("../../uikit-tests/Probe514")
    sourceSets.getByName("main").kotlin.directories += registryViewSources.get().asFile.path
}

tasks.named("preBuild") { dependsOn(copyRegistryViews) }

dependencies {
    implementation(project(":bakenative"))
    testImplementation(libs.junit)
}
