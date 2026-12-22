package com.bakenative.demo

import android.app.Activity
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import com.bakenative.BakeNativeRootView
import java.io.File

/**
 * BakeNative real-device verification & benchmark Activity.
 *
 * Launch via adb:
 *   adb shell am start -n com.bakenative.demo/.BenchActivity \
 *       --es bundle /data/local/tmp/bake_bench/app.hbc \
 *       --es baked /data/local/tmp/bake_bench/frame.baked \
 *       --ez pss true
 *
 * If no `--es bundle` is supplied, loads an embedded self-contained 500-row virtualized
 * coin-list stress test with 10Hz live fixed-box `<Text>` quote updates.
 */
class BenchActivity : Activity() {
    companion object {
        private const val TAG = "bn"
    }

    private var rootView: BakeNativeRootView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        val tCreate = SystemClock.uptimeMillis()
        super.onCreate(savedInstanceState)
        Log.i(TAG, "activityCreate=$tCreate")

        val root = BakeNativeRootView(this).apply {
            isAppRoot = true
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            measureHermesPss = intent.getBooleanExtra("pss", true)
        }
        rootView = root
        setContentView(root)

        val dm = resources.displayMetrics
        val wDp = dm.widthPixels.toFloat() / dm.density
        val hDp = dm.heightPixels.toFloat() / dm.density

        val bundlePath = intent.getStringExtra("bundle")
        val bakedPath = intent.getStringExtra("baked")

        val hbcBytes = when {
            !bundlePath.isNullOrBlank() && File(bundlePath).exists() -> File(bundlePath).readBytes()
            else -> runCatching { assets.open("bundles/app.hbc").readBytes() }
                .getOrElse { defaultInlineBenchJs().toByteArray(Charsets.UTF_8) }
        }
        val bakedBytes = when {
            !bakedPath.isNullOrBlank() && File(bakedPath).exists() -> File(bakedPath).readBytes()
            else -> runCatching { assets.open("bundles/frame.baked").readBytes() }.getOrNull()
        }

        root.loadBundle(bakedBytes, hbcBytes, wDp, hDp)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        rootView?.onTrimMemory()
    }

    override fun onDestroy() {
        rootView?.destroy()
        rootView = null
        super.onDestroy()
    }

    private fun defaultInlineBenchJs(): String = """
        (function() {
          var W = globalThis.__bnViewport ? globalThis.__bnViewport.width : 412;
          var H = globalThis.__bnViewport ? globalThis.__bnViewport.height : 880;
          var ROW_H = 64, POOL = 18, COUNT = 500;
          var coins = [];
          var syms = ["BTC","ETH","SOL","XRP","ADA","DOGE","AVAX","DOT","LINK","UNI"];
          for (var i = 0; i < COUNT; i++) {
            coins.push({
              sym: syms[i % syms.length] + "-" + (i + 1),
              price: 100 + (i % 50) * 13.75,
              chg: ((i % 7) - 3) * 0.85,
              pts: [4,22, 18,16, 32,20, 48,10, 64,14, 80,8, 92,12]
            });
          }
          var root = __bn.root();
          var col = __bn.create(0); // View
          __bn.style(col, 12, W, 0); __bn.style(col, 13, H, 0);
          __bn.style(col, 68, 0xFFF8FAFC, 0);

          var hdr = __bn.create(0);
          __bn.style(hdr, 12, W, 0); __bn.style(hdr, 13, 56, 0);
          __bn.style(hdr, 68, 0xFF0F172A, 0);
          __bn.style(hdr, 24, 16, 0); __bn.style(hdr, 21, 14, 0);
          var hdrTxt = __bn.create(1);
          __bn.style(hdrTxt, 12, W - 32, 0); __bn.style(hdrTxt, 13, 28, 0);
          __bn.style(hdrTxt, 81, 0xFFFFFFFF, 0); __bn.style(hdrTxt, 82, 18, 0); __bn.style(hdrTxt, 83, 700, 0);
          __bn.text(hdrTxt, "BakeNative CoinList (500 rows)");
          __bn.insert(hdr, hdrTxt, null);
          __bn.insert(col, hdr, null);

          var list = __bn.create(4); // List -> BakeRecyclerList
          __bn.style(list, 12, W, 0); __bn.style(list, 13, H - 56, 0);
          __bn.style(list, 108, COUNT, 0); __bn.style(list, 109, ROW_H, 0);
          __bn.handlers(list, 2);
          var listKey = __bn.key(list);

          var slots = [];
          var slotRow = [];
          for (var s = 0; s < POOL; s++) {
            var row = __bn.create(0);
            __bn.style(row, 1, 1, 0); // flexDirection: row
            __bn.style(row, 4, 2, 0); // alignItems: center
            __bn.style(row, 12, W, 0); __bn.style(row, 13, ROW_H, 0);
            __bn.style(row, 24, 16, 0); __bn.style(row, 22, 16, 0);
            __bn.style(row, 68, (s % 2 === 0) ? 0xFFFFFFFF : 0xFFF1F5F9, 0);

            var nameT = __bn.create(1);
            __bn.style(nameT, 12, 120, 0); __bn.style(nameT, 13, 22, 0);
            __bn.style(nameT, 81, 0xFF0F172A, 0); __bn.style(nameT, 82, 15, 0); __bn.style(nameT, 83, 600, 0);
            __bn.text(nameT, coins[s].sym);

            var chart = __bn.createCustom(1); // Chart
            __bn.style(chart, 12, 96, 0); __bn.style(chart, 13, 32, 0);
            __bn.style(chart, 75, coins[s].chg >= 0 ? 0xFF16A34A : 0xFFDC2626, 0);
            __bn.chart(chart, coins[s].pts);

            var priceT = __bn.create(1);
            __bn.style(priceT, 12, 130, 0); __bn.style(priceT, 13, 22, 0);
            __bn.style(priceT, 81, 0xFF1E293B, 0); __bn.style(priceT, 82, 15, 0); __bn.style(priceT, 83, 700, 0);
            __bn.style(priceT, 88, 2, 0); // right align
            __bn.text(priceT, "$" + coins[s].price.toFixed(2));

            __bn.insert(row, nameT, null);
            __bn.insert(row, chart, null);
            __bn.insert(row, priceT, null);
            __bn.insert(list, row, null);
            slots.push({ nameT: nameT, chart: chart, priceT: priceT });
            slotRow.push(s);
          }

          globalThis.__bnDispatch = function(key, type, payload) {
            if (key === listKey && type === "bind") {
              var slot = Math.floor(payload / 16777216);
              var pos = Math.floor(payload % 16777216);
              if (slot >= 0 && slot < POOL && pos >= 0 && pos < COUNT) {
                slotRow[slot] = pos;
                var c = coins[pos];
                __bn.text(slots[slot].nameT, c.sym);
                __bn.text(slots[slot].priceT, "$" + c.price.toFixed(2));
                __bn.style(slots[slot].chart, 75, c.chg >= 0 ? 0xFF16A34A : 0xFFDC2626, 0);
                __bn.chart(slots[slot].chart, c.pts);
                __bn.commit();
              }
              return true;
            }
            if (key === listKey && type === "unbind") {
              var u = Math.floor(payload);
              if (u >= 0 && u < POOL) slotRow[u] = -1;
              return true;
            }
            return false;
          };

          __bn.insert(col, list, null);
          __bn.insert(root, col, null);
          __bn.commit();

          // 10Hz live fixed-box quote ticks -> verify layoutMs == 0.000
          var tick = 0;
          setInterval(function() {
            tick++;
            for (var k = 0; k < 4; k++) {
              var s = (tick + k) % POOL;
              var r = slotRow[s];
              if (r >= 0 && r < COUNT) {
                coins[r].price += (tick % 2 === 0 ? 0.13 : -0.11);
                __bn.text(slots[s].priceT, "$" + coins[r].price.toFixed(2));
              }
            }
            var st = __bn.commit();
            if (tick <= 5 || tick % 20 === 0) {
              console.log("quoteTick=" + tick + " layoutMs=" + st.layoutMs.toFixed(4) + " hostCalls=" + st.hostCalls);
            }
          }, 100);
        })();
    """.trimIndent()
}
