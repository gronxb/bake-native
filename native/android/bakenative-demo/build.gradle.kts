plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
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
    buildFeatures { compose = true }

    defaultConfig {
        applicationId = "com.bakenative.demo"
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
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    packaging {
        jniLibs.useLegacyPackaging = false
    }

    sourceSets.getByName("main").kotlin.directories += registryViewSources.get().asFile.path
}

tasks.named("preBuild") { dependsOn(copyRegistryViews) }

dependencies {
    implementation(project(":bakenative"))
    // Only for the probe of #739: reads a heap dump in the app.
    implementation("com.squareup.leakcanary:shark-android:2.14")
    // Only for the probe of #739.
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.recyclerview)
    implementation("androidx.viewpager2:viewpager2:1.1.0")
    testImplementation(libs.junit)
}
