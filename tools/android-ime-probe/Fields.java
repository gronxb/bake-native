package com.bakenative.imeprobe;

import android.app.Activity;
import android.os.Bundle;
import android.widget.EditText;
import android.widget.LinearLayout;

/** Two plain Android fields, the reference for compose.sh. */
public class Fields extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(40, 160, 40, 40);
        for (String name : new String[] {"Message", "Name"}) {
            EditText field = new EditText(this);
            field.setHint(name);
            field.setSingleLine(true);
            form.addView(field, new LinearLayout.LayoutParams(-1, 160));
        }
        setContentView(form);
    }
}
