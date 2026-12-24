package com.bakenative.consumer;

import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import com.bakenative.BakeNativeRootView;
import com.bakenative.BakeNativeScreen;

/**
 * Java, so that the app needs no Kotlin plugin. The root view and the screens reach the whole host.
 * It must not use the action bar itself: R8 would then keep what the host looks up by name.
 */
public final class MainActivity extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        BakeNativeRootView root = new BakeNativeRootView(this);
        BakeNativeScreen.INSTANCE.installStack(this, root);
        BakeNativeScreen.INSTANCE.returnOnBack(this);
        BakeNativeScreen.INSTANCE.zoomTransitions(this);
        setContentView(root);
    }
}
