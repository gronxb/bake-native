// BakeNative on Android: Gradle build for the Signal Engine host library and benchmark app.
//   :bakenative       the Signal Engine host library (`com.bakenative.BakeNativeRootView`, JNI to Rust core)
//   :bakenative-demo  standalone benchmark / device verification Activity (`BenchActivity`)
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "bakenative-android"
include(":bakenative")
include(":bakenative-demo")
include(":registry-modules")
