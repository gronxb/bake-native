package com.bakenative.imeprobe;

import android.app.Activity;
import android.os.Bundle;
import android.widget.EditText;
import android.widget.LinearLayout;

/** Plain Android fields, the reference for compose.sh: two of one line and a textarea. */
public class Fields extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(40, 160, 40, 40);
        for (String name : new String[] {"Message", "Name", "Notes"}) {
            EditText field = new EditText(this);
            field.setHint(name);
            field.setContentDescription(name); // the hint is gone once there is text
            field.setSingleLine(!name.equals("Notes"));
            form.addView(field, new LinearLayout.LayoutParams(-1, name.equals("Notes") ? 400 : 160));
        }
        setContentView(form);
    }
}
