plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
    `maven-publish`
}

// The runtime AAR: one libbakenative.so per ABI (Hermes and the C++ runtime linked in) instead of the
// development libraries (libbakenative.so, libhermesvm.so, libc++_shared.so).
val runtimeAar = providers.gradleProperty("bakenative.runtimeAar").map { it.toBoolean() }.getOrElse(false)

android {
    namespace = "com.bakenative"
    compileSdk = 37
    buildFeatures { buildConfig = true; compose = true }

    defaultConfig {
        minSdk = 29
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("boolean", "BAKENATIVE_RUNTIME_AAR", runtimeAar.toString())
        consumerProguardFiles("consumer-rules.pro")
        if (runtimeAar) consumerProguardFiles("runtime-consumer-rules.pro")
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
    }
    testOptions { unitTests { isReturnDefaultValues = true; isIncludeAndroidResources = true } }
}

androidComponents {
    onVariants { variant ->
        variant.sources.jniLibs?.addStaticSourceDirectory(if (runtimeAar) "build/runtimeJniLibs" else "build/rustJniLibs")
        if (runtimeAar) variant.sources.assets?.addStaticSourceDirectory("build/runtimeNotices")
    }
}

dependencies {
    api("androidx.fragment:fragment:1.8.9")
    api("androidx.transition:transition:1.6.0")
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.profileinstaller)
    implementation(libs.zxing.core)
    implementation("com.squareup.okhttp3:okhttp:5.3.2")
    compileOnly(libs.androidx.annotation)
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation(libs.junit)
    // Only for the probe. The compiler plugin wants the Compose runtime on the main class path too.
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    testImplementation(libs.androidx.compose.foundation)
    testImplementation(libs.androidx.activity.compose)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.json)
}

// A failed test prints its message (expected and actual), not only its line.
tasks.withType<Test>().configureEach {
    testLogging { exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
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
