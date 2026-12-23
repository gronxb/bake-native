# The Rust core invokes Direct Kotlin host callbacks and native methods through JNI by name.
-keep class com.bakenative.BakeNativeRootView { *; }
-keep class com.bakenative.BakeViewHost { *; }
-keep class com.bakenative.BakeNativeIntl { *; }
