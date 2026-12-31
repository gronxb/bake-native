package com.bakenative.consumer;

import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import com.bakenative.BakeNativeRootView;

/**
 * A page under AppCompat's action bar. It must not use the bar itself: R8 would then keep what the host
 * looks up by name.
 */
public final class BarActivity extends AppCompatActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(new BakeNativeRootView(this));
    }
}
