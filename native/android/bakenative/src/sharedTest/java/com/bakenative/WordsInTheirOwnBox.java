package com.bakenative;

/**
 * How many words are cut in a box of exactly the width that was measured for them. The host tests and the device test
 * count the same words: Robolectric has one native text library for all API levels below 35, so only a device shows how
 * Android 9 rounds the width of a letter. The caller sets the font, Bake Parity Sans.
 */
public final class WordsInTheirOwnBox {
    private static final String[] WORDS = {
        "extraordinary", "Controls", "Settings", "Notifications", "Wavelength", "Travel", "AVATAR", "Yesterday",
        "minimum", "illuminate", "Subscription", "Overview", "typography", "Javascript", "BakeNative", "account",
    };
    private static final float[] SIZES = {10f, 11f, 12f, 13f, 14f, 15f, 16f, 17f, 18f, 20f, 22f, 24f, 28f, 32f, 36f, 40f};
    private static final float[] DENSITIES = {1f, 2f, 2.625f, 3f};

    private WordsInTheirOwnBox() {}

    /** One line for each density with a cut word. Empty when every word stays whole. */
    public static String cut() {
        StringBuilder wrong = new StringBuilder();
        for (float density : DENSITIES) {
            BakeTextMeasurer measurer = new BakeTextMeasurer(density, null);
            int cut = 0;
            String first = "";
            for (String word : WORDS) {
                for (float size : SIZES) {
                    long whole = measurer.measure(word, size, 400, 0, -1f);
                    float width = Float.intBitsToFloat((int) (whole >>> 32));
                    // Twice, so that the letters a cut leaves over need lines of their own.
                    long twice = measurer.measure(word + " " + word, size, 400, 0, width);
                    int lines = Math.round(Float.intBitsToFloat((int) twice) / Float.intBitsToFloat((int) whole));
                    if (lines == 2) continue;
                    if (cut++ == 0) first = word + " at " + size + " dp, " + lines + " lines";
                }
            }
            if (cut > 0) {
                wrong.append("density ").append(density).append(": ").append(cut).append(" of ")
                    .append(WORDS.length * SIZES.length).append(" words cut, the first is ").append(first).append('\n');
            }
        }
        return wrong.toString();
    }
}
