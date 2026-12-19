/** Android-free JVM receiver for the Windows JNI transport test. */
final class CommitReceiver {
    byte[] ops;
    int[] ints;
    float[] floats;
    String[] strings;
    int commits;
    long target;
    float opacity;
    float tx;

    void applyCommitBatch(byte[] ops, int[] ints, float[] floats, String[] strings) {
        this.ops = ops;
        this.ints = ints;
        this.floats = floats;
        this.strings = strings;
        commits++;
    }

    void setOpacityDirect(long id, float value) {
        target = id;
        opacity = value;
    }

    void setTransformDirect(long id, float a, float b, float c, float d, float tx, float ty, float ox, float oy) {
        if (target != id) throw new AssertionError("wrong transform target");
        this.tx = tx;
    }
}
