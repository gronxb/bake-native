# Fling and Screen: one fling with a known speed, and what is on the screen

Source of `fling.jar`, SHA-256 `783f582a91991739ce8038a18ab1a4604711e0e866bd2c27fe554e30cd5f007d`. Not for merge. The jar is not in git.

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

`Screen` prints the accessibility tree of the active window as `uiautomator dump` does, with the same classes of the system, but it does not wait
for a second without a change. On a page that changes every second `uiautomator dump` gives up. The caller has to check that what it reads
stands still, and must not run it while frames are measured: an open accessibility connection makes Android do more work.

```sh
adb shell CLASSPATH=/data/local/tmp/fling.jar:/system/framework/uiautomator.jar app_process / Screen /data/local/tmp/scroll.xml
```
