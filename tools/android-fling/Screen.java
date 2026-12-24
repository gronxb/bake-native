import android.app.UiAutomation;
import android.graphics.Point;
import android.os.SystemClock;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.lang.reflect.Method;
import java.nio.file.Files;

/**
 * What is on the screen, in the format of `uiautomator dump` and by the same classes of the system, but without its wait for a second in which
 * nothing changes: a page that changes every second never has one. The caller has to make sure that what it reads stands still.
 *   CLASSPATH=/data/local/tmp/fling.jar:/system/framework/uiautomator.jar app_process / Screen <file for the text, removed again>
 */
public final class Screen {
  private static final long LIMIT_MS = 5000;

  public static void main(String[] args) throws Exception {
    Class<?> wrapper = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
    Object shell = wrapper.getConstructor().newInstance();
    wrapper.getMethod("connect").invoke(shell);
    int status = 1;
    try {
      wrapper.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(shell, false);
      UiAutomation automation = (UiAutomation) wrapper.getMethod("getUiAutomation").invoke(shell);
      // Just after the connection there may be no window yet.
      AccessibilityNodeInfo root = automation.getRootInActiveWindow();
      for (long end = SystemClock.uptimeMillis() + LIMIT_MS; root == null && SystemClock.uptimeMillis() < end; ) {
        SystemClock.sleep(50);
        root = automation.getRootInActiveWindow();
      }
      if (root == null) throw new IllegalStateException("no active window within " + LIMIT_MS + " ms");
      Display display = display();
      Point size = new Point();
      display.getRealSize(size);
      File file = new File(args[0]);
      file.delete();
      Method dump = Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper")
          .getMethod("dumpWindowToFile", AccessibilityNodeInfo.class, File.class, int.class, int.class, int.class);
      dump.invoke(null, root, file, display.getRotation(), size.x, size.y);
      System.out.write(Files.readAllBytes(file.toPath()));
      System.out.println();
      file.delete();
      status = 0;
    } catch (Throwable error) {
      error.printStackTrace(System.out);
    } finally {
      wrapper.getMethod("disconnect").invoke(shell);
    }
    System.out.flush();
    // The connection's thread would keep the process alive.
    System.exit(status);
  }

  private static Display display() throws Exception {
    Class<?> global = Class.forName("android.hardware.display.DisplayManagerGlobal");
    Object instance = global.getMethod("getInstance").invoke(null);
    return (Display) global.getMethod("getRealDisplay", int.class).invoke(instance, Display.DEFAULT_DISPLAY);
  }
}
