package com.bakenative;

import java.util.Arrays;
import java.util.List;

/**
 * Words with a color that starts inside them, in one font. The core measures an Arabic word as one text and other
 * words part by part, and the box is as wide as that. The host tests and the device test use the same words:
 * Robolectric has one native text library for all API levels below 35, so only a device shows the widths of Android 9.
 * The font is the one of the system.
 */
public final class WordsInTwoColors {
    public static final float SIZE_DP = 40f;
    public static final float LINE_DP = 60f;

    public final String first;
    public final String second;
    /** Arabic: the letters join over the edge of the color. */
    public final boolean joined;

    private WordsInTwoColors(String first, String second, boolean joined) {
        this.first = first;
        this.second = second;
        this.joined = joined;
    }

    /** Joined, the first word is wider than its parts and the other two are narrower. */
    public static final List<WordsInTwoColors> ARABIC = Arrays.asList(
        new WordsInTwoColors("\u0628\u062D", "\u062B", true),
        new WordsInTwoColors("\u062C\u0645", "\u064A\u0644", true),
        new WordsInTwoColors("\u0645\u062D", "\u0645\u062F", true)
    );

    /**
     * As one text "AV" has kerning and "fi" can be one letter. A color parts them here: Android draws each color on
     * its own, and the core measures them so. Chromium 159.0.8154.6 parts neither of them.
     */
    public static final List<WordsInTwoColors> LATIN = Arrays.asList(
        new WordsInTwoColors("A", "V", false),
        new WordsInTwoColors("f", "i", false)
    );

    public String text() {
        return first + second;
    }

    public float partsPx(float density) {
        return widthPx(first, density) + widthPx(second, density);
    }

    /** The width that the core gives the text, in device pixels. */
    public float corePx(float density) {
        return joined ? widthPx(text(), density) : partsPx(density);
    }

    private float widthPx(String part, float density) {
        BakeTextMeasurer measurer = new BakeTextMeasurer(density, null);
        float[] advances = measurer.runAdvances("", part, SIZE_DP, 400, false, joined, 0, null);
        float sum = 0f;
        for (int i = 0; i < part.length(); i++) sum += advances[i];
        return sum * density;
    }
}
