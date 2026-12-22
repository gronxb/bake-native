package com.bakenative.consumer;

import android.app.Activity;
import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Process;
import android.util.Log;
import android.view.WindowManager;
import com.bakenative.TextBench;
import kotlin.Unit;

/** Runs the bench once, on its own thread, so that the app stays responsive. Results: logcat, tag TextBench. */
public final class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) throw new IllegalStateException("debuggable: no usable time");
        HandlerThread thread = new HandlerThread("bench", Process.THREAD_PRIORITY_URGENT_DISPLAY);
        thread.start();
        new Handler(thread.getLooper()).post(() -> {
            try {
                TextBench.report(this, line -> { Log.i("TextBench", line); return Unit.INSTANCE; });
            } catch (Throwable error) {
                Log.e("TextBench", "BENCH FAILED", error);
            }
        });
    }
}
