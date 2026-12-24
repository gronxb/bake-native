# The Rust core invokes Direct Kotlin host callbacks and native methods through JNI by name.
-keep class com.bakenative.BakeNativeRootView { *; }
-keep class com.bakenative.BakeViewHost { *; }
-keep class com.bakenative.BakeNativeIntl { *; }
-keep class com.bakenative.BakeFontMatch { native <methods>; }
-keep class com.bakenative.BakeDecorationLines { native <methods>; }
# A backdrop blur leaves Compose hosts out, and finds them by this name (BakeBackdropBlur.kt).
-keepnames class androidx.compose.ui.platform.AbstractComposeView
# Only these classes name Android classes newer than Android 9. If R8 inlined or merged them, or gave
# their parameters exact types, code that Android 9 runs would name them too, and crash.
-keep,allowshrinking,allowobfuscation class com.bakenative.newer.** { *; }
