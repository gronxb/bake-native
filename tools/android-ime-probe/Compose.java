package com.bakenative.imeprobe;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.inputmethodservice.InputMethodService;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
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

    @Override
    public void onDestroy() {
        current = null;
        super.onDestroy();
    }

    @Override
    public View onCreateInputView() {
        View keys = new View(this);
        keys.setBackgroundColor(0xff445566);
        keys.setMinimumHeight(Math.round(240 * getResources().getDisplayMetrics().density));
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
            case "half": // after delete: stays composing, compose.sh then taps the other field
                compose("하", "한글한하");
                compose("한", "한글한한");
                break;
            default:
                Log.i("ImeCompose", "BAD no script " + name);
        }
        handler.postDelayed(() -> Log.i("ImeCompose", "== " + name), delay);
    }

    private void compose(String text, String want) {
        step("compose '" + text + "'", want, ic -> ic.setComposingText(text, 1));
    }

    /** One call, then a look at the field after the page had time to answer it. */
    private void step(String what, String want, Consumer<InputConnection> call) {
        handler.postDelayed(() -> {
            InputConnection ic = getCurrentInputConnection();
            if (ic != null) call.accept(ic);
        }, delay);
        delay += 250;
        handler.postDelayed(() -> {
            InputConnection ic = getCurrentInputConnection();
            String got = ic == null ? "no field" : ic.getTextBeforeCursor(100, 0) + "|" + ic.getTextAfterCursor(100, 0);
            Log.i("ImeCompose", (got.equals(want + "|") ? "OK " : "BAD ") + what + ": want " + want + "| got " + got);
        }, delay);
        delay += 50;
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
