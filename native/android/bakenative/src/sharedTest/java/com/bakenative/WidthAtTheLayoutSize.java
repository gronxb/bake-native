package com.bakenative;

import android.graphics.Paint;

/**
 * How far the width of a line at the layout size can be from its width at the real size, and lines to try it with. The
 * bound follows from Android's rounding, not from measured widths. Android cuts a font size to 1/64 px. Android 14 cuts
 * the width of each letter and the space of each kerned pair to 1/256 px, and Android 9 rounds them to the nearest. So
 * each of them loses less than 1/256 px, and the size loses what it has beyond a multiple of 1/64 px:
 *
 * <pre>(letters + kerned pairs) / 256 + width in em * (size - size cut to 1/64 px)</pre>
 */
public final class WidthAtTheLayoutSize {
    /** 13 px is a multiple of 1/64 px, 13.3 px is not. */
    private static final float[] SIZES_PX = {13f, 13.3f, 120f, 300f};
    private static final int[] LETTERS = {20, 30, 40, 80};
    private static final int UNITS_PER_EM = 2048;

    private static final String SENTENCE = "The quick brown fox jumps over the lazy dog and runs away. ";
    private static final String LATIN = SENTENCE + SENTENCE;
    // From `kern` in GPOS and `hmtx` of BakeParitySans-Regular.ttf and BakeCorpusSans-Regular.ttf.
    private static final int[] LATIN_PAIRS = {4, 7, 8, 14};
    private static final int[] LATIN_UNITS = {19694, 30283, 38571, 77720};
    private static final int KOREAN_UNITS = 1884;

    private WidthAtTheLayoutSize() {}

    public static double bound(int letters, int pairs, double em, float sizePx) {
        double cut = Math.floor(sizePx * 64.0) / 64.0;
        return (letters + pairs) / 256.0 + em * (sizePx - cut);
    }

    /** The width of [text] at [sizePx], measured at [scale] times that size. */
    public static float width(Paint paint, String text, float sizePx, float scale) {
        paint.setTextSize(sizePx * scale);
        return paint.getRunAdvance(text, 0, text.length(), 0, text.length(), false, text.length()) / scale;
    }

    /** One line for each Latin text that is out of its bound. [paint] has Bake Parity Sans. */
    public static String latin(Paint paint, float layoutScale) {
        StringBuilder wrong = new StringBuilder();
        for (int i = 0; i < LETTERS.length; i++) {
            check(paint, layoutScale, LATIN.substring(0, LETTERS[i]), LATIN_PAIRS[i], LATIN_UNITS[i], wrong);
        }
        return wrong.toString();
    }

    /**
     * The planted fault: a layout size that is 0.25 % too large. The bound of the shortest text, 20 letters, has to
     * reject it at each font size. Empty when it does.
     */
    public static String wrongSizeNotRejected(Paint paint, float layoutScale) {
        StringBuilder missed = new StringBuilder();
        for (float size : SIZES_PX) {
            String text = LATIN.substring(0, LETTERS[0]);
            float apart = Math.abs(width(paint, text, size * 1.0025f, layoutScale) - width(paint, text, size, 1f));
            double bound = bound(text.length(), LATIN_PAIRS[0], (double) LATIN_UNITS[0] / UNITS_PER_EM, size);
            String row = "planted, 20 letters at " + size + " px: " + apart + " px apart, bound " + bound;
            System.out.println(row);
            if (apart < bound) missed.append(row).append('\n');
        }
        return missed.toString();
    }

    /** The same for Korean, which has no kerned pairs. [paint] has Bake Corpus Sans. */
    public static String korean(Paint paint, float layoutScale) {
        StringBuilder wrong = new StringBuilder();
        for (int letters : LETTERS) {
            check(paint, layoutScale, korean(letters), 0, letters * KOREAN_UNITS, wrong);
        }
        return wrong.toString();
    }

    public static String korean(int letters) {
        StringBuilder text = new StringBuilder();
        while (text.length() < letters) text.append("\uad6d\uaddc");
        return text.toString();
    }

    private static void check(Paint paint, float layoutScale, String text, int pairs, int units, StringBuilder wrong) {
        double em = (double) units / UNITS_PER_EM;
        for (float size : SIZES_PX) {
            float real = width(paint, text, size, 1f);
            float layout = width(paint, text, size, layoutScale);
            double bound = bound(text.length(), pairs, em, size);
            String row = text.length() + " letters at " + size + " px: " + real + " px, at the layout size " + layout
                + " px, bound " + bound;
            System.out.println(row);
            // Also the setup: with another font the width in em is another one.
            if (Math.abs(layout - em * size) > bound) {
                wrong.append("SETUP, the font file has ").append(em * size).append(" px: ").append(row).append('\n');
            }
            if (Math.abs(layout - real) >= bound) wrong.append(row).append('\n');
        }
    }
}
