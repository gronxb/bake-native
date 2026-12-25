package com.bakenative;

import java.util.Arrays;
import java.util.List;

/**
 * Texts whose last word has two colors, and is wider as a whole than the sum of its two parts. The core measures each
 * part alone and makes the box as wide as the sum. The host tests and the device test use the same texts:
 * Robolectric has one native text library for all API levels below 35, so only a device shows the widths of Android 9.
 * The font is the one of the system.
 */
public final class WordsInTwoStyles {
    public static final float SIZE_DP = 24f;
    public static final float LINE_DP = 36f;

    public final String name;
    public final String first;
    public final String second;
    public final boolean rtl;
    public final float spacingDp;

    private WordsInTwoStyles(String name, String first, String second, boolean rtl, float spacingDp) {
        this.name = name;
        this.first = first;
        this.second = second;
        this.rtl = rtl;
        this.spacingDp = spacingDp;
    }

    /** Arabic letters join over the edge of a style. The end of the third letter is wider than its form alone. */
    public static final List<WordsInTwoStyles> ALL = Arrays.asList(
        new WordsInTwoStyles("Arabic word", "\u0628\u062D", "\u062B", true, 0f),
        new WordsInTwoStyles("Arabic word after a space", "\u0641\u064A \u062A\u062D", "\u062A", true, 0f),
        // The core measures without the spacing and adds it. Android draws "fi" as two letters when there is some.
        new WordsInTwoStyles("letter-spacing", "of", "fice", false, 1f),
        new WordsInTwoStyles("letter-spacing after a space", "our of", "fice", false, 1f)
    );

    /** Korean breaks between any two syllables, so this text has two lines in a narrower box, without a space. */
    public static final WordsInTwoStyles KOREAN =
        new WordsInTwoStyles("Korean without a space", "\uAC00\uB098\uB2E4", "\uB77C\uB9C8\uBC14", false, 0f);

    public String text() {
        return first + second;
    }

    /** The width of the box in device pixels: the sum of the parts, up to the next 1/64, as the core makes it. */
    public float boxPx(float density) {
        BakeTextMeasurer measurer = new BakeTextMeasurer(density, null);
        double sum = (double) spacingDp * text().length() + widthDp(measurer, first) + widthDp(measurer, second);
        return (float) (Math.ceil(sum * density * 64) / 64);
    }

    private double widthDp(BakeTextMeasurer measurer, String part) {
        float[] advances = measurer.runAdvances("", part, SIZE_DP, 400, false, rtl, 0, null);
        double sum = 0;
        for (int i = 0; i < part.length(); i++) sum += advances[i];
        return sum;
    }
}
