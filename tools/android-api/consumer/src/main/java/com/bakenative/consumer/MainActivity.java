package com.bakenative.consumer;

import android.os.Bundle;
import androidx.fragment.app.FragmentActivity;
import com.bakenative.BakeNativeRootView;
import com.bakenative.BakeNativeScreen;

/** Java, so that the app needs no Kotlin plugin. The root view and the screens reach the whole host. */
public final class MainActivity extends FragmentActivity {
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
