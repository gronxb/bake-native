// An app that uses the packaged AAR as another company's app does: its own build, its own R8.
// tools/check-android-dex.ts builds it and reads its dex.
//   -Pagp=<version>        Android Gradle plugin, which brings R8 (default: the one of this repository)
//   -PcompileSdk=<level>
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
    plugins {
        id("com.android.application") version providers.gradleProperty("agp").getOrElse("9.4.1")
    }
}

dependencyResolutionManagement {
    repositories {
        maven { url = uri(providers.gradleProperty("bakenative.maven").get()) }
        google()
        mavenCentral()
    }
}

rootProject.name = "bakenative-dex-check"
