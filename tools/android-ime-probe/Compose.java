package com.bakenative.imeprobe;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.inputmethodservice.InputMethodService;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.InputConnection;
import java.util.function.Consumer;

/**
 * A keyboard that writes composed Korean the way a real one does. compose.sh starts its scripts:
 * am broadcast -n com.bakenative.imeprobe/.Compose\$Go --es run word
 * After each call it reads the field back and logs OK or BAD.
 */
public class Compose extends InputMethodService {
    private static Compose current;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long delay;

    public static class Go extends BroadcastReceiver {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (current == null) Log.i("ImeCompose", "BAD the keyboard is not running");
            else current.run(intent.getStringExtra("run"));
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        current = this;
    }

    /** For film.sh, on the same clock as the log lines of the film's test build. */
    private static void time(String what) {
        Log.i("ImeTimes", what + " " + System.nanoTime() / 1000);
    }

    @Override
    public void onWindowShown() {
        super.onWindowShown();
        time("window");
    }

    @Override
    public void onWindowHidden() {
        super.onWindowHidden();
        time("window");
    }

    @Override
    public void onDestroy() {
        current = null;
        super.onDestroy();
    }

    @Override
    public View onCreateInputView() {
        int height = Math.round(240 * getResources().getDisplayMetrics().density);
        View keys = new View(this) {
            /** A plain View takes all the height it is offered, which is the whole screen. */
            @Override
            protected void onMeasure(int width, int offered) {
                setMeasuredDimension(MeasureSpec.getSize(width), height);
            }
        };
        // film.mjs finds the keyboard in a picture by this colour.
        keys.setBackgroundColor(0xff445566);
        return keys;
    }

    @Override
    public boolean onEvaluateFullscreenMode() {
        return false;
    }

    private void run(String name) {
        delay = 0;
        switch (name) {
            case "word": // one composition for the whole word, into an empty field
                compose("하", "하");
                compose("한", "한");
                compose("한그", "한그");
                compose("한글", "한글");
                step("commit 한글", "한글", ic -> ic.commitText("한글", 1));
                break;
            case "syllables": // after word: each syllable is its own composition
                for (String part : new String[] {"ㅎ", "하", "한"}) compose(part, "한글" + part);
                step("commit 한", "한글한", ic -> ic.commitText("한", 1));
                for (String part : new String[] {"ㄱ", "그", "글"}) compose(part, "한글한" + part);
                step("commit 글", "한글한글", ic -> ic.commitText("글", 1));
                break;
            case "delete": // after syllables: backspace takes the composition apart, then a whole syllable
                for (String part : new String[] {"하", "한", "하", "ㅎ", ""}) compose(part, "한글한글" + part);
                step("delete 1", "한글한", ic -> ic.deleteSurroundingText(1, 0));
                break;
            case "cursor": // after delete: the cursor leaves the composition, by the keyboard and by the left key
                compose("하", "한글한하");
                compose("한", "한글한한");
                step("cursor to 1", "한|글한한", ic -> ic.setSelection(1, 1));
                step("finish", "한|글한한", InputConnection::finishComposingText);
                compose("가", "한가|글한한");
                step("commit 각", "한각|글한한", ic -> ic.commitText("각", 1));
                compose("나", "한각나|글한한");
                // What a field does with a key during a composition is for the plain fields to say.
                step("left key", null, ic -> {
                    ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_LEFT));
                    ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_LEFT));
                });
                step("finish after the key", null, InputConnection::finishComposingText);
                step("cursor to the end", "한각나글한한", ic -> ic.setSelection(6, 6));
                break;
            case "half": // after cursor: stays composing, compose.sh then taps another field
                compose("하", "한각나글한한하");
                compose("한", "한각나글한한한");
                break;
            case "other": // after half and a tap on another field: what that one has, compared with the plain field
                step("read the other field", null, ic -> {});
                break;
            default:
                Log.i("ImeCompose", "BAD no script " + name);
        }
        handler.postDelayed(() -> Log.i("ImeCompose", "== " + name), delay);
    }

    private void compose(String text, String want) {
        step("compose '" + text + "'", want, ic -> ic.setComposingText(text, 1));
    }

    /** One call, then a look at the field after the page had time to answer it. want: null for "as the plain field does", | for the cursor. */
    private void step(String what, String want, Consumer<InputConnection> call) {
        handler.postDelayed(() -> {
            InputConnection ic = getCurrentInputConnection();
            if (ic != null) call.accept(ic);
        }, delay);
        delay += 180;
        handler.postDelayed(() -> {
            InputConnection ic = getCurrentInputConnection();
            String got = ic == null ? "no field" : ic.getTextBeforeCursor(100, 0) + "|" + ic.getTextAfterCursor(100, 0);
            String wanted = want == null || want.indexOf('|') >= 0 ? want : want + "|";
            String verdict = wanted == null ? "SAME? " : got.equals(wanted) ? "OK " : "BAD ";
            Log.i("ImeCompose", verdict + what + ": want " + wanted + " got " + got);
        }, delay);
        delay += 30;
    }

    @Override
    public void onUpdateSelection(int oldStart, int oldEnd, int start, int end, int composingStart, int composingEnd) {
        super.onUpdateSelection(oldStart, oldEnd, start, end, composingStart, composingEnd);
        Log.i("ImeCompose", "selection " + start + ".." + end + " composing " + composingStart + ".." + composingEnd);
    }

    @Override
    public void onStartInput(android.view.inputmethod.EditorInfo info, boolean restarting) {
        super.onStartInput(info, restarting);
        Log.i("ImeCompose", "input starts, restarting=" + restarting);
    }
}
