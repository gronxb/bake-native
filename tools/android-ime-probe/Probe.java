package com.bakenative.imeprobe;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.PixelFormat;
import android.graphics.drawable.ColorDrawable;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowManager.LayoutParams;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.PopupWindow;

/**
 * What each window learns about the keyboard below API 30, for #557. Extras: mode (nothing, pan, resize),
 * edge (lay out behind the bars), dialog or sheet (the field is in a dialog that fills the screen, or floats at the
 * bottom), late (the second window comes while the keyboard is open), second (how the second window is made:
 * popup, lynx or screen).
 */
public class Probe extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String step = "start";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String mode = getIntent().getStringExtra("mode");
        int adjust = "pan".equals(mode) ? LayoutParams.SOFT_INPUT_ADJUST_PAN
            : "resize".equals(mode) ? LayoutParams.SOFT_INPUT_ADJUST_RESIZE : LayoutParams.SOFT_INPUT_ADJUST_NOTHING;
        boolean edge = getIntent().getBooleanExtra("edge", false);
        boolean sheet = getIntent().getBooleanExtra("sheet", false);
        boolean inDialog = sheet || getIntent().getBooleanExtra("dialog", false);

        EditText text = field("Text", InputType.TYPE_CLASS_TEXT);
        EditText number = field("Number", InputType.TYPE_CLASS_NUMBER);
        LinearLayout fields = new LinearLayout(this);
        fields.setOrientation(LinearLayout.VERTICAL);
        fields.setPadding(40, 200, 40, 40);
        fields.addView(text);
        fields.addView(number);

        Window window = getWindow();
        window.setSoftInputMode(adjust | LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
        if (inDialog) {
            setContentView(new View(this));
            watch("activity", window.getDecorView());
            Dialog dialog = new Dialog(this, sheet ? 0 : android.R.style.Theme_Translucent_NoTitleBar) {
                @Override
                public void onWindowFocusChanged(boolean focus) {
                    super.onWindowFocusChanged(focus);
                    Log.i("ImeProbe", step + " FOCUS dialog " + focus);
                }

                @Override
                public boolean dispatchKeyEvent(KeyEvent event) {
                    return back("dialog", event) || super.dispatchKeyEvent(event);
                }
            };
            dialog.setContentView(fields);
            dialog.setCancelable(false);
            window = dialog.getWindow();
            window.setSoftInputMode(adjust | LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
            window.setGravity(Gravity.BOTTOM);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                sheet ? ViewGroup.LayoutParams.WRAP_CONTENT : ViewGroup.LayoutParams.MATCH_PARENT);
            dialog.show();
            watch("dialog", window.getDecorView());
        } else {
            setContentView(fields);
            watch("activity", window.getDecorView());
        }
        View decor = window.getDecorView();
        if (edge) {
            decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
        String second = getIntent().getStringExtra("second");
        if (second != null) {
            handler.postDelayed(() -> addSecondWindow(second, decor), getIntent().getBooleanExtra("late", false) ? 3000 : 500);
        }

        at(1500, "closed", null);
        at(1600, "open-text", text);
        at(4000, "open-number", number);
        at(6500, "wait-for-back", null);
        at(13000, "done", null);
        handler.postDelayed(() -> step("end"), 13100);
    }

    private EditText field(String hint, int type) {
        EditText field = new EditText(this);
        field.setHint(hint);
        field.setInputType(type);
        return field;
    }

    private void addSecondWindow(String kind, View decor) {
        View content = new View(this);
        if (kind.equals("popup")) {
            // Attached to the window with the field, as large as that window. Can be the keyboard's target.
            PopupWindow second = new PopupWindow(content, 0, ViewGroup.LayoutParams.MATCH_PARENT);
            second.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            second.setInputMethodMode(PopupWindow.INPUT_METHOD_NEEDED);
            second.setTouchable(false);
            second.setFocusable(false);
            second.showAtLocation(decor, Gravity.NO_GRAVITY, 0, 0);
        } else if (kind.equals("lynx")) {
            // A window of its own beside the others, with the flags of Lynx's KeyboardMonitor.
            Dialog second = new Dialog(this);
            second.setContentView(content);
            Window window = second.getWindow();
            window.setGravity(Gravity.LEFT);
            window.setBackgroundDrawable(new ColorDrawable(0));
            window.setLayout(2, ViewGroup.LayoutParams.MATCH_PARENT);
            window.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            window.addFlags(LayoutParams.FLAG_NOT_TOUCH_MODAL | LayoutParams.FLAG_NOT_FOCUSABLE | LayoutParams.FLAG_ALT_FOCUSABLE_IM);
            window.clearFlags(LayoutParams.FLAG_DIM_BEHIND | LayoutParams.FLAG_FULLSCREEN | LayoutParams.FLAG_TRANSLUCENT_STATUS
                | LayoutParams.FLAG_LAYOUT_IN_SCREEN | LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
            window.getDecorView().setElevation(0);
            window.getDecorView().setOutlineProvider(null);
            second.show();
        } else {
            // Attached, but laid out in the screen. Is never the keyboard's target.
            LayoutParams params = new LayoutParams(1, ViewGroup.LayoutParams.MATCH_PARENT, LayoutParams.TYPE_APPLICATION_PANEL,
                LayoutParams.FLAG_NOT_FOCUSABLE | LayoutParams.FLAG_NOT_TOUCHABLE | LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSPARENT);
            params.gravity = Gravity.LEFT | Gravity.TOP;
            params.softInputMode = LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
            params.token = decor.getWindowToken();
            getWindowManager().addView(content, params);
        }
        watch("second", content);
    }

    /** Logs the state at the end of the step before, then starts the next one. */
    private void at(long ms, String name, EditText focus) {
        handler.postDelayed(() -> {
            step(name);
            if (focus == null) return;
            focus.requestFocus();
            getSystemService(InputMethodManager.class).showSoftInput(focus, 0);
        }, ms);
    }

    private void step(String name) {
        for (Runnable report : reports) report.run();
        step = name;
        Log.i("ImeProbe", "== " + name);
    }

    private final java.util.ArrayList<Runnable> reports = new java.util.ArrayList<>();

    @SuppressWarnings("deprecation")
    private void watch(String name, View view) {
        reports.add(() -> report("settled", name, view));
        view.getViewTreeObserver().addOnGlobalLayoutListener(() -> report("layout", name, view));
    }

    @SuppressWarnings("deprecation")
    private void report(String why, String name, View view) {
        WindowInsets insets = view.getRootWindowInsets();
        Rect visible = new Rect();
        view.getWindowVisibleDisplayFrame(visible);
        int[] screen = new int[2];
        view.getLocationOnScreen(screen);
        Log.i("ImeProbe", step + " " + why + " window=" + name
            + " system=" + (insets == null ? "none" : insets.getSystemWindowInsetBottom())
            + " stable=" + (insets == null ? "none" : insets.getStableInsetBottom())
            + " visibleBottom=" + visible.bottom + " top=" + screen[1] + " height=" + view.getHeight() + ime(insets));
    }

    /** The keyboard's own inset and whether it is open, which a window can only ask for from API 30. */
    private static String ime(WindowInsets insets) {
        if (Build.VERSION.SDK_INT < 30 || insets == null) return "";
        return " ime=" + insets.getInsets(WindowInsets.Type.ime()).bottom + " open=" + insets.isVisible(WindowInsets.Type.ime());
    }

    private boolean back(String name, KeyEvent event) {
        if (event.getKeyCode() != KeyEvent.KEYCODE_BACK) return false;
        Log.i("ImeProbe", step + " BACK REACHED " + name + " action=" + event.getAction());
        return true;
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        return back("activity", event) || super.dispatchKeyEvent(event);
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        Log.i("ImeProbe", step + " FOCUS activity " + focus);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
