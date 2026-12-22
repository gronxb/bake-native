package com.bakenative

import android.os.Bundle
import android.view.View.MeasureSpec
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.roundToInt
import org.json.JSONObject
import org.junit.Test

class RootHeightProbe {
    @Test fun originalPage() {
        val runner = InstrumentationRegistry.getInstrumentation()
        runner.runOnMainSync {
            val view = BakeNativeRootView(runner.targetContext)
            try {
                check(view.loadStylesheet(".scroller { width: 100%; height: 100%; overflow-y: auto; } .content { height: 600px; flex-shrink: 0; }"))
                val w = (320 * view.density).roundToInt()
                val h = (300 * view.density).roundToInt()
                view.measure(MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
                view.layout(16, 72, 16 + w, 72 + h)
                check(view.viewportHDp > 0)
                val js = """
                    var scroller = __bn.create(0), content = __bn.create(0);
                    __bn.className(scroller, "scroller");
                    __bn.className(content, "content");
                    __bn.insert(scroller, content, null);
                    __bn.insert(__bn.root(), scroller, null);
                    __bn.commit();
                """.trimIndent()
                checkNotNull(view.jniStartHermesAndHydrate(view.nativeHandle, js.toByteArray(), view.viewportWDp, view.viewportHDp, view.density))
                val dump = JSONObject(checkNotNull(view.jniLayoutDumpJson(view.nativeHandle)))
                val nodes = dump.getJSONArray("nodes")
                val box = nodes.getJSONObject(0).getJSONArray("rect")
                val inner = nodes.getJSONObject(1).getJSONArray("rect")
                val line = "Root498 Android available=${view.viewportHDp} applied=${dump.getDouble("applied")} " +
                    "layout=${dump.getDouble("layout")} document=${view.contentHeightDp()} scroller=$box content=$inner"
                android.util.Log.i("Root498", line)
                runner.sendStatus(2, Bundle().apply { putString("stream", "\n$line\n") })
            } finally {
                view.destroy()
            }
        }
    }
}
