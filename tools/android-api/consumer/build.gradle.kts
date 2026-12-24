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

dependencies {
    implementation("com.bakenative:bakenative:" + providers.gradleProperty("bakenative.version").get())
    // The host looks members of AppCompat up by name (tools/android-api/by-name.ts).
    "appcompatImplementation"("androidx.appcompat:appcompat:1.7.0")
}
