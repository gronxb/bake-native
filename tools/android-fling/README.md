# Fling: one fling with a known speed, sent on the device

Source of `fling.jar`, SHA-256 `b542cc2e6e0c92aa96aaa78c664b56f3aef94d6a09d2248f2a57d08ddca5d3d5`. Not for merge. The jar is not in git.

Build (JDK 11 or newer, Android SDK with a platform `android-3x` and build-tools):

```sh
ANDROID_HOME=<sdk> sh tools/android-fling/build.sh
```

The jar above was built with `d8` 9.2.4-dev in debug mode, `--min-api 28`. Another version of `d8` or `javac` can give another SHA-256 for the same source.

Run:

```sh
adb push fling.jar /data/local/tmp/fling.jar
adb shell CLASSPATH=/data/local/tmp/fling.jar app_process / Fling <x> <from y> <to y> [duration ms, default 96]
```
