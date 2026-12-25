import android.icu.util.ULocale;
/** The first question for a likely name in a process that has its list of locales already, as BakeNativeIntl asks it. For causes only. */
public class Likely {
    public static void main(String[] a) {
        StringBuilder list = new StringBuilder();
        for (ULocale l : ULocale.getAvailableLocales()) list.append(l.toLanguageTag()).append('\n');
        new android.icu.text.DecimalFormat("0", new android.icu.text.DecimalFormatSymbols(ULocale.forLanguageTag("en-US"))).format(1);
        long t0 = System.nanoTime();
        String first = ULocale.addLikelySubtags(ULocale.forLanguageTag("zh-TW")).toLanguageTag();
        long t1 = System.nanoTime();
        String second = ULocale.addLikelySubtags(ULocale.forLanguageTag("zh-HK")).toLanguageTag();
        long t2 = System.nanoTime();
        System.out.println(first + " " + (t1 - t0) + " " + second + " " + (t2 - t1));
    }
}
