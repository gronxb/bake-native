package com.bakenative;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import androidx.compose.runtime.Composer;
import androidx.compose.ui.platform.AbstractComposeView;

/** A Compose host that counts its draws. It has no content and starts no composition. In Java, see ComposeBox. */
final class ComposeHost extends AbstractComposeView {
    int draws = 0;

    ComposeHost(Context context) {
        super(context, null, 0);
    }

    @Override
    protected boolean getShouldCreateCompositionOnAttachedToWindow() {
        return false;
    }

    @Override
    public void Content(Composer composer, int changed) {}

    @Override
    protected void dispatchDraw(Canvas canvas) {
        draws++;
        canvas.drawColor(Color.GREEN);
    }
}
