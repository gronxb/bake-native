# The Rust core invokes Direct Kotlin host callbacks and native methods through JNI by name.
-keep class com.bakenative.BakeNativeRootView { *; }
-keep class com.bakenative.BakeViewHost { *; }
-keep class com.bakenative.BakeNativeIntl { *; }
-keep class com.bakenative.BakeFontMatch { native <methods>; }
-keep class com.bakenative.BakeListGoalRule { native <methods>; }
-keep class com.bakenative.BakeListSlotNeedRule { native <methods>; }
-keep class com.bakenative.BakeDecorationLines { native <methods>; }
# A backdrop blur leaves Compose hosts out, and finds them by this name (BakeBackdropBlur.kt).
-keepnames class androidx.compose.ui.platform.AbstractComposeView
# Only these classes name Android classes newer than Android 9. If R8 inlined or merged them, or gave
# their parameters exact types, code that Android 9 runs would name them too, and crash.
-keep,allowshrinking,allowobfuscation class com.bakenative.newer.** { *; }
# AppCompat's action bar is found by these names, because the library does not depend on AppCompat. R8 sees no
# use of them and would remove them. -keepclassmembers is enough here: the host gets the bar from the app's own
# activity, so both classes are in the app, and their class names are not looked up.
-keepclassmembers class androidx.appcompat.app.AppCompatActivity {
    public androidx.appcompat.app.ActionBar getSupportActionBar();
}
-keepclassmembers class androidx.appcompat.app.ActionBar {
    public boolean isShowing();
    public int getDisplayOptions();
    public android.view.View getCustomView();
    public android.content.Context getThemedContext();
    public java.lang.CharSequence getTitle();
    public void setTitle(java.lang.CharSequence);
    public java.lang.CharSequence getSubtitle();
    public void setSubtitle(java.lang.CharSequence);
    public void setCustomView(android.view.View);
    public void setCustomView(android.view.View, androidx.appcompat.app.ActionBar$LayoutParams);
    public void setDisplayShowCustomEnabled(boolean);
    public void show();
    public void hide();
}
# The host looks this class up by its own name and creates it, and nothing else may use it: it needs -keep.
-keep class androidx.appcompat.app.ActionBar$LayoutParams {
    public <init>(int, int, int);
}
