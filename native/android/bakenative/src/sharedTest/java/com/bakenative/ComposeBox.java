package com.bakenative;

import androidx.compose.foundation.layout.BoxKt;
import androidx.compose.ui.Modifier;
import androidx.compose.ui.platform.ComposeView;
import kotlin.Unit;

/**
 * An empty Compose box. In Java, because the Compose compiler plugin, which Kotlin needs for this one call,
 * also checks the main sources and wants the Compose runtime in the library itself.
 */
final class ComposeBox {
    private ComposeBox() {}

    static void show(ComposeView view, Modifier modifier) {
        view.setContent((composer, changed) -> {
            BoxKt.Box(modifier, composer, 0);
            return Unit.INSTANCE;
        });
    }
}
