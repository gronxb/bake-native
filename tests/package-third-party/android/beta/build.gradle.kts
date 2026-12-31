plugins { id("com.android.library") }

// Generated inputs (BakeNativePackage.json, .so files, relocated sources): tests/package-third-party/run.ts.
val gen = file(providers.gradleProperty("fixtureGen").get()).resolve("beta")

android {
    namespace = "com.bakenative.example.beta"
    compileSdk = 37
    defaultConfig { minSdk = 28 }
    resourcePrefix = "beta_"
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addStaticSourceDirectory(gen.resolve("assets").path)
        variant.sources.jniLibs?.addStaticSourceDirectory(gen.resolve("jniLibs").path)
        variant.sources.java?.addStaticSourceDirectory(gen.resolve("java").path)
    }
}

