plugins { id("com.android.library") }

// Generated inputs (BakeNativePackage.json, .so files, relocated sources): tests/package-third-party/run.ts.
val gen = file(providers.gradleProperty("fixtureGen").get()).resolve("sneaky")

android {
    namespace = "com.bakenative.example.sneaky"
    compileSdk = 37
    defaultConfig { minSdk = 28 }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addStaticSourceDirectory(gen.resolve("assets").path)
        variant.sources.jniLibs?.addStaticSourceDirectory(gen.resolve("jniLibs").path)
        variant.sources.java?.addStaticSourceDirectory(file("../acme/src/main/java").path)
    }
}

