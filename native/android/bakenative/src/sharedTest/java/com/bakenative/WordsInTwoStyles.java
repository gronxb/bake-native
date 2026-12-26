package com.bakenative;

import java.util.Arrays;
import java.util.List;

/**
 * Texts in two colors with letter-spacing, wider than the core's box. The core measures each part without the spacing
 * and adds it. Without spacing "fi" is one letter, with it Android draws two, which are wider. The host tests and the
 * device test use the same texts: Robolectric has one native text library for all API levels below 35, so only a device
 * shows the widths of Android 9.
 * The font is the one of the system.
 */
public final class WordsInTwoStyles {
    public static final float SIZE_DP = 24f;
    public static final float LINE_DP = 36f;

    public final String name;
    public final String first;
    public final String second;
    public final float spacingDp;

    private WordsInTwoStyles(String name, String first, String second, float spacingDp) {
        this.name = name;
        this.first = first;
        this.second = second;
        this.spacingDp = spacingDp;
    }

    public static final List<WordsInTwoStyles> ALL = Arrays.asList(
        new WordsInTwoStyles("one word", "of", "fice", 1f),
        new WordsInTwoStyles("after a space", "our of", "fice", 1f)
    );

    /** Korean breaks between any two syllables, so this text has two lines in a narrower box, without a space. */
    public static final WordsInTwoStyles KOREAN =
        new WordsInTwoStyles("Korean without a space", "\uAC00\uB098\uB2E4", "\uB77C\uB9C8\uBC14", 0f);

    public String text() {
        return first + second;
    }

    public float boxPx(float density) {
        return boxPx(density, spacingDp, first, second);
    }

    /** The width of the box in device pixels: the sum of the parts, up to the next 1/64, as the core makes it. */
    static float boxPx(float density, float spacingDp, String... parts) {
        BakeTextMeasurer measurer = new BakeTextMeasurer(density, null);
        double sum = 0;
        for (String part : parts) {
            float[] advances = measurer.runAdvances("", part, SIZE_DP, 400, false, false, 0, null);
            for (int i = 0; i < part.length(); i++) sum += (double) advances[i] + spacingDp;
        }
        return (float) (Math.ceil(sum * density * 64) / 64);
    }
}
