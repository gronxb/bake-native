import org.gradle.api.artifacts.result.UnresolvedDependencyResult
import org.gradle.api.attributes.Attribute

plugins {
    id("com.android.application")
}

layout.buildDirectory = file(providers.gradleProperty("out").get())

android {
    namespace = "com.bakenative.consumer"
    compileSdk = providers.gradleProperty("compileSdk").getOrElse("37").toInt()

    defaultConfig {
        minSdk = 28
        providers.gradleProperty("below").orNull?.let { minSdk = it.toInt() }
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    buildTypes {
        release {
            // Full mode is R8's default.
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    // Two apps in one build: AppCompat changes what R8 keeps and merges, and an app may have none.
    flavorDimensions += "libraries"
    productFlavors {
        create("plain")
        create("appcompat")
    }
    lint { checkReleaseBuilds = false }
}

val runtimeAar = "com.bakenative:bakenative:" + providers.gradleProperty("bakenative.version").get()

dependencies {
    implementation(runtimeAar)
    // The host looks members of AppCompat up by name (tools/android-api/by-name.ts).
    "appcompatImplementation"("androidx.appcompat:appcompat:1.7.0")
}

// Resolve the publication as an Android app does, in isolation from the consumer plugin's own
// Kotlin version. A runtime-only dependency can upgrade the host's compiler classpath as well.
val publishedRuntime = configurations.detachedConfiguration(dependencies.create(runtimeAar))
val plainRuntime = configurations.matching { it.name == "plainReleaseRuntimeClasspath" }
tasks.register("checkRuntimeKotlin") {
    doLast {
        val source = plainRuntime.single().attributes
        fun <T : Any> copy(key: Attribute<T>) {
            publishedRuntime.attributes.attribute(key, requireNotNull(source.getAttribute(key)))
        }
        for (key in source.keySet()) copy(key)
        val graph = publishedRuntime.incoming.resolutionResult
        val unresolved = graph.allDependencies.filterIsInstance<UnresolvedDependencyResult>()
        check(unresolved.isEmpty()) { unresolved.joinToString("\n") { "${it.requested}: ${it.failure.message}" } }
        val stdlibs = graph.allComponents.mapNotNull { it.moduleVersion }.filter {
            it.group == "org.jetbrains.kotlin" && (it.name == "kotlin-stdlib" || it.name.startsWith("kotlin-stdlib-"))
        }
        check(stdlibs.any { it.name == "kotlin-stdlib" }) { "No Kotlin standard library resolved for $runtimeAar" }
        val incompatible = stdlibs.filterNot { it.version.matches(Regex("""(1\.[0-9]+|2\.0)\.[0-9]+""")) }
        check(incompatible.isEmpty()) { "Kotlin 2.0 host cannot use $runtimeAar with ${incompatible.joinToString()}" }
        println("$runtimeAar resolves ${stdlibs.joinToString()}")
    }
}
