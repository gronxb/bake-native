/** Android-free JVM receiver for the JNI transport test. */
final class CommitReceiver {
    byte[] ops;
    int[] ints;
    float[] floats;
    String[] strings;
    int commits, transforms, opacities;
    long target;
    float opacity;
    float tx;

    int callsAfterFailure;
    int freed;

    void onDocumentFreed() {
        freed++;
    }

    private boolean failed;

    // Use a proxy so the receiver stays a single class file in the JNI harness.
    Object throwingCollection(String operation) {
        failed = false;
        callsAfterFailure = 0;
        Class<?> type = operation.equals("get") ? java.util.List.class : java.util.Map.class;
        java.lang.reflect.InvocationHandler handler = (proxy, method, args) -> {
            if (failed) callsAfterFailure++;
            String name = method.getName();
            if (name.equals(operation)) {
                failed = true;
                throw new IllegalStateException(operation);
            }
            switch (name) {
                case "size": return 3;
                case "entrySet": return java.util.Collections.singleton(proxy);
                case "getKey": return "key";
                default: return null;
            }
        };
        return java.lang.reflect.Proxy.newProxyInstance(null,
            new Class<?>[] {type, java.util.Map.Entry.class}, handler);
    }

    Object[] callback(boolean fail) {
        if (fail) throw new IllegalStateException("callback");
        return new Object[] {2, null};
    }

    void applyCommitBatch(byte[] ops, int[] ints, float[] floats, String[] strings) {
        this.ops = ops;
        this.ints = ints;
        this.floats = floats;
        this.strings = strings;
        commits++;
    }

    void setOpacityDirect(long id, float value) {
        target = id;
        opacities++;
        opacity = value;
    }

    void setTransformDirect(long id, float a, float b, float c, float d, float tx, float ty, float ox, float oy) {
        if (target != id) throw new AssertionError("wrong transform target");
        transforms++;
        this.tx = tx;
    }
}
