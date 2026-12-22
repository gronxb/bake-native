package com.bakenative.imeprobe;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager.LayoutParams;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * What plain Android does when the keyboard makes a ScrollView smaller, for #563: the form of examples/keyboard with
 * EditTexts. adjustResize; extra edge lays the window out behind the bars. Extra shape: plain (Company is in the lower half), tall (Company has 40
 * lines and the caret in the last line above 560 dp of the ScrollView, the same line on every version), away (Company has the focus but is scrolled out of
 * view before the keyboard comes), away-wrap (the same with wrap_content as Company's height, so that a smaller
 * ScrollView measures it again and TextView brings its caret into view by itself).
 */
public class Form extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String step = "start";
    private ScrollView scroll;
    private EditText company;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String shape = getIntent().getStringExtra("shape");
        boolean tall = "tall".equals(shape);
        boolean away = shape.startsWith("away");
        boolean wrap = tall || shape.equals("away-wrap");
        getWindow().setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_RESIZE | LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);

        if (getIntent().getBooleanExtra("edge", false)) {
            if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
            else getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }

        LinearLayout screen = column(0);
        // Takes the focus at the start, so that no field has it.
        screen.setFocusableInTouchMode(true);
        TextView header = new TextView(this);
        header.setText("Plain Android: " + shape);
        header.setTextSize(20);
        header.setPadding(dp(16), dp(14), dp(16), 0);
        screen.addView(header, new LinearLayout.LayoutParams(-1, dp(tall ? 60 : 280)));
        scroll = new ScrollView(this);
        LinearLayout form = column(16);
        for (String name : new String[] {"Name", "Email", "Phone", "Company", "Street", "City", "Postal code", "Notes"}) {
            TextView label = new TextView(this);
            label.setText(name);
            label.setTextSize(13);
            form.addView(label, new LinearLayout.LayoutParams(-1, dp(18)));
            EditText field = new EditText(this);
            field.setHint(name);
            boolean lines = tall && name.equals("Company");
            field.setInputType(InputType.TYPE_CLASS_TEXT | (lines ? InputType.TYPE_TEXT_FLAG_MULTI_LINE : 0));
            if (lines) {
                StringBuilder text = new StringBuilder("line 1");
                for (int i = 2; i <= 40; i++) text.append("\nline ").append(i);
                field.setText(text);
                field.setGravity(Gravity.TOP);
            }
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, wrap && name.equals("Company") ? -2 : dp(name.equals("Notes") ? 96 : 44));
            params.topMargin = dp(6);
            params.bottomMargin = dp(14);
            form.addView(field, params);
            if (name.equals("Company")) company = field;
        }
        View rest = new View(this);
        form.addView(rest, new LinearLayout.LayoutParams(-1, dp(away ? 900 : 1)));
        scroll.addView(form);
        screen.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(screen);
        scroll.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> {
            if (b - t != ob - ot) report("resized from " + (ob - ot));
        });
        scroll.setOnScrollChangeListener((v, x, y, ox, oy) -> report("scrolled from " + oy));

        at(1500, "focus", () -> {
            company.requestFocus();
        });
        at(2300, "ready", () -> {
            if (away) scroll.scrollTo(0, company.getBottom() + dp(40));
            // After the focus has scrolled the page, so that both versions start from the same place.
            if (tall) {
                int line = caretLine();
                company.setSelection(company.getLayout().getLineStart(line));
                Log.i("ImeForm", "caret line=" + line + " page height=" + scroll.getHeight());
            }
        });
        at(4500, "open", () -> getSystemService(InputMethodManager.class).showSoftInput(company, 0));
        at(8500, "back", () -> { });
        at(13000, "done", () -> { });
    }

    /** The last line that is completely above 560 dp of the ScrollView: visible without the keyboard, covered with it. */
    private int caretLine() {
        int[] at = new int[2];
        int[] end = new int[2];
        company.getLocationInWindow(at);
        scroll.getLocationInWindow(end);
        int bottom = end[1] + Math.min(scroll.getHeight(), dp(560)) - at[1] - company.getTotalPaddingTop();
        return Math.max(0, company.getLayout().getLineForVertical(bottom) - 1);
    }

    private LinearLayout column(int padding) {
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(padding), dp(padding), dp(padding), dp(padding));
        return column;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    /** Logs the state at the end of the step before, then starts the next one. */
    private void at(long ms, String name, Runnable run) {
        handler.postDelayed(() -> {
            report("settled");
            step = name;
            Log.i("ImeForm", "== " + name);
            run.run();
        }, ms);
    }

    /** The field and the caret's line in px from the top of the ScrollView: visible from 0 to height. */
    private void report(String why) {
        int top = company.getTop() - scroll.getScrollY();
        String caret = "none";
        if (company.getLayout() != null && company.getSelectionEnd() >= 0) {
            int line = company.getLayout().getLineForOffset(company.getSelectionEnd());
            int text = top + company.getTotalPaddingTop() - company.getScrollY();
            caret = (text + company.getLayout().getLineTop(line)) + ".." + (text + company.getLayout().getLineBottom(line));
        }
        Log.i("ImeForm", step + " " + why + " height=" + scroll.getHeight() + " scrollY=" + scroll.getScrollY()
            + " field=" + top + ".." + (top + company.getHeight()) + " caret=" + caret);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
