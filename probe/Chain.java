import java.io.File; import java.util.*; import shark.*;
public class Chain {
  static ReferenceMatcher ignore(String c, String f) { return new IgnoredReferenceMatcher(new ReferencePattern.InstanceFieldPattern(c, f)); }
  public static void main(String[] a) {
    Set<String> want = new HashSet<>(Arrays.asList(a).subList(1, a.length));
    LeakingObjectFinder finder = new FilteringLeakingObjectFinder(List.of(o -> o instanceof HeapObject.HeapInstance i && want.contains(i.getInstanceClassName())));
    List<ReferenceMatcher> weak = List.of(ignore("java.lang.ref.WeakReference", "referent"), ignore("java.lang.ref.SoftReference", "referent"),
      ignore("java.lang.ref.PhantomReference", "referent"), ignore("java.lang.ref.Reference", "referent"), ignore("java.lang.ref.Finalizer", "next"), ignore("java.lang.ref.Finalizer", "prev"), ignore("java.lang.ref.Finalizer", "element"), ignore("java.lang.ref.FinalizerReference", "referent"));
    System.out.println(new HeapAnalyzer(s -> {}).analyze(new File(a[0]), finder, weak, false, List.of(), MetadataExtractor.Companion.getNO_OP(), null));
  }
}
