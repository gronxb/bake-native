package com.bakenative

import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.TextView

/** Keep the selected label inside the CSS content box and use native rows in the menu. */
internal class BakeSelectAdapter(context: Context, labels: List<String>) :
    ArrayAdapter<String>(context, android.R.layout.simple_spinner_item, labels) {
    init {
        setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
    }

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View =
        super.getView(position, convertView, parent).also { label ->
            if (label is TextView) {
                label.isSingleLine = true
                label.ellipsize = TextUtils.TruncateAt.END
                label.gravity = Gravity.CENTER_VERTICAL
                label.setPadding(label.paddingLeft, 0, label.paddingRight, 0)
                label.includeFontPadding = false
            }
        }
}
