package com.bakenative.imeprobe;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.view.WindowManager.LayoutParams;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.PopupMenu;
import java.util.List;

/**
 * What the system tells a plain Android page about the keyboard while another window of the app is on top of it: a
 * dialog with its own field, a menu, an alert. The same windows as HostDialogTour in the example app, without
 * BakeNative. The window lies behind the bars and has adjustResize, because below Android 11 a window with
 * adjustNothing is told nothing. dialogs.sh runs it.
 */
public class Dialogs extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long stepStart;
    private int told;
    private int drawn;
    private int count;
    private EditText field;
    private Dialog dialog;
    private PopupMenu menu;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_RESIZE | LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        FrameLayout page = new FrameLayout(this);
        // Takes the focus at the start, so that no field has it.
        page.setFocusableInTouchMode(true);
        field = new EditText(this);
        field.setHint("Page field");
        FrameLayout.LayoutParams place = new FrameLayout.LayoutParams(800, -2, Gravity.TOP);
        place.topMargin = 300;
        page.addView(field, place);
        setContentView(page);
        page.setOnApplyWindowInsetsListener((view, insets) -> {
            int now = keyboard(insets);
            if (now != told) say("told " + now);
            told = now;
            return insets;
        });
        page.getViewTreeObserver().addOnPreDrawListener(() -> {
            if (told != drawn) say("drawn " + told);
            drawn = told;
            return true;
        });
        page.getViewTreeObserver().addOnWindowFocusChangeListener(focus -> say("focus " + focus));
        if (Build.VERSION.SDK_INT >= 30) Movement.follow(page, this);

        step("open", this::openOurs);
        step("dialog-field", () -> {
            dialog = new Dialog(this);
            EditText input = new EditText(this);
            input.setHint("Host field");
            dialog.setTitle("Host dialog");
            dialog.setContentView(input, new ViewGroup.LayoutParams(800, -2));
            dialog.getWindow().setSoftInputMode(LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
            input.requestFocus();
            dialog.show();
        });
        step("dialog-field-closed", () -> dialog.dismiss());
        step("reopen-1", this::openOurs);
        step("menu", () -> {
            menu = new PopupMenu(this, field);
            menu.getMenu().add("One");
            menu.getMenu().add("Two");
            menu.show();
        });
        step("menu-closed", () -> menu.dismiss());
        step("reopen-2", this::openOurs);
        step("alert", () -> dialog = new AlertDialog.Builder(this).setMessage("No field here").setPositiveButton("OK", null).show());
        step("alert-closed", () -> dialog.dismiss());
        // Not the page's keyboard: is a page told about it when it has no field with the focus?
        step("no-focus", () -> {
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(field.getWindowToken(), 0);
            page.requestFocus();
        });
        step("dialog-only", () -> {
            dialog = new Dialog(this);
            EditText input = new EditText(this);
            dialog.setContentView(input, new ViewGroup.LayoutParams(800, -2));
            dialog.getWindow().setSoftInputMode(LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
            input.requestFocus();
            dialog.show();
        });
        step("dialog-only-closed", () -> dialog.dismiss());
        step("done", () -> { });
    }

    /** The keyboard over the window, from its bottom edge. */
    @SuppressWarnings("deprecation")
    private static int keyboard(WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 30) return insets.getInsets(WindowInsets.Type.ime()).bottom;
        int bottom = insets.getSystemWindowInsetBottom();
        return bottom > insets.getStableInsetBottom() ? bottom : 0;
    }

    void say(String what) {
        Log.i("ImeDialogs", (SystemClock.uptimeMillis() - stepStart) + " " + what);
    }

    private void openOurs() {
        field.requestFocus();
        getSystemService(InputMethodManager.class).showSoftInput(field, 0);
    }

    private void step(String name, Runnable run) {
        handler.postDelayed(() -> {
            Log.i("ImeDialogs", "settled told=" + told + " focus=" + hasWindowFocus());
            Log.i("ImeDialogs", "== " + name);
            stepStart = SystemClock.uptimeMillis();
            run.run();
        }, 2000 + 3000L * count++);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    /** Its own class, because the callback's class does not exist before Android 11. */
    private static final class Movement extends WindowInsetsAnimation.Callback {
        private final Dialogs page;

        private Movement(Dialogs page) {
            super(DISPATCH_MODE_CONTINUE_ON_SUBTREE);
            this.page = page;
        }

        static void follow(View view, Dialogs page) {
            view.setWindowInsetsAnimationCallback(new Movement(page));
        }

        private static boolean isKeyboard(WindowInsetsAnimation animation) {
            return (animation.getTypeMask() & WindowInsets.Type.ime()) != 0;
        }

        @Override
        public WindowInsetsAnimation.Bounds onStart(WindowInsetsAnimation animation, WindowInsetsAnimation.Bounds bounds) {
            if (isKeyboard(animation)) page.say("animation starts");
            return bounds;
        }

        @Override
        public WindowInsets onProgress(WindowInsets insets, List<WindowInsetsAnimation> running) {
            return insets;
        }

        @Override
        public void onEnd(WindowInsetsAnimation animation) {
            if (isKeyboard(animation)) page.say("animation ends");
        }
    }
}
