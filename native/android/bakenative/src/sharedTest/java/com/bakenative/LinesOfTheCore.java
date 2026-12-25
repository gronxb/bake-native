package com.bakenative;

import java.util.Arrays;
import java.util.List;

/**
 * Texts whose number of lines cannot be read from the box: only the core knows it. With letter-spacing a text can be
 * drawn a little wider than the core measured it, see `WordsInTwoStyles`. The host tests and the device test use the
 * same texts. The font is the one of the system.
 */
public final class LinesOfTheCore {
    public final String name;
    /** One text for each style. */
    public final List<String> parts;
    /** 0 is left, 3 is justify. */
    public final int textAlign;
    public final float spacingDp;
    /** The lines that the core has counted. */
    public final int lines;
    /** The height of the box. A box can be higher than its lines, for example when its row stretches it. */
    public final int boxLines;
    /** So much narrower than its text the box is, in device pixels. */
    public final float narrowerPx;

    private LinesOfTheCore(
        String name, List<String> parts, int textAlign, float spacingDp, int lines, int boxLines, float narrowerPx
    ) {
        this.name = name;
        this.parts = parts;
        this.textAlign = textAlign;
        this.spacingDp = spacingDp;
        this.lines = lines;
        this.boxLines = boxLines;
        this.narrowerPx = narrowerPx;
    }

    private static final List<String> KOREAN = Arrays.asList("\uAC00\uB098\uB2E4\uB77C\uB9C8\uBC14");
    private static final List<String> WORDS = Arrays.asList("our office");

    /** The box does not say how many lines the core has counted, and a guess from it is wrong. */
    public static final List<LinesOfTheCore> UNKNOWN = Arrays.asList(
        new LinesOfTheCore("Korean, two lines", KOREAN, 0, 1f, 2, 2, 1f),
        new LinesOfTheCore("words, two lines", WORDS, 0, 1f, 2, 2, 1f),
        new LinesOfTheCore("two styles, one line in a high box", Arrays.asList("our of", "fice"), 0, 1f, 1, 2, 0f),
        new LinesOfTheCore("justified, one line in a high box", WORDS, 3, 1f, 1, 2, 0f)
    );

    /** The same kinds of text where the guess is right. */
    public static final List<LinesOfTheCore> KNOWN = Arrays.asList(
        new LinesOfTheCore("Korean, one line", KOREAN, 0, 1f, 1, 1, 0f),
        new LinesOfTheCore("words, one line", WORDS, 0, 1f, 1, 1, 0f),
        new LinesOfTheCore("words without spacing, two lines", WORDS, 0, 0f, 2, 2, 1f),
        new LinesOfTheCore("words without spacing, one line in a high box", WORDS, 0, 0f, 1, 2, 0f),
        new LinesOfTheCore("two styles, two lines", Arrays.asList("our of", "fice"), 0, 1f, 2, 2, 1f)
    );

    public float boxPx(float density) {
        return WordsInTwoStyles.boxPx(density, spacingDp, parts.toArray(new String[0])) - narrowerPx;
    }
}
