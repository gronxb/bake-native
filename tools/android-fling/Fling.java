import android.os.SystemClock;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.MotionEvent;
import java.lang.reflect.Method;
import java.util.concurrent.locks.LockSupport;

/**
 * One fling with a sure speed, sent on the device: a move every 8 ms at constant speed, the lift 8 ms after the last move.
 *   CLASSPATH=/data/local/tmp/fling.jar app_process / Fling <x> <from y> <to y> [duration ms, default 96]
 * Prints the lift on the clock of the frames (CLOCK_MONOTONIC, ns) and the longest delay of an event against its plan.
 */
public final class Fling {
  private static final int STEP_MS = 8;

  public static void main(String[] args) throws Exception {
    float x = Float.parseFloat(args[0]);
    float from = Float.parseFloat(args[1]);
    float to = Float.parseFloat(args[2]);
    int moves = Math.max(4, (args.length > 3 ? Integer.parseInt(args[3]) : 96) / STEP_MS);
    Object input = input();
    Method inject = input.getClass().getMethod("injectInputEvent", InputEvent.class, int.class);

    long start = SystemClock.uptimeMillis() + 20;
    long late = 0;
    long lift = 0;
    for (int i = 0; i <= moves + 1; i++) {
      long at = start + (long) i * STEP_MS;
      while (SystemClock.uptimeMillis() < at) LockSupport.parkNanos(200_000);
      late = Math.max(late, SystemClock.uptimeMillis() - at);
      int action = i == 0 ? MotionEvent.ACTION_DOWN : i <= moves ? MotionEvent.ACTION_MOVE : MotionEvent.ACTION_UP;
      float y = from + (to - from) * Math.min(i, moves) / moves;
      MotionEvent event = MotionEvent.obtain(start, at, action, x, y, 0);
      event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
      // 0: do not wait for the app, so a slow frame cannot stretch the gesture.
      if (!(Boolean) inject.invoke(input, event, 0)) throw new IllegalStateException("event " + i + " refused");
      if (action == MotionEvent.ACTION_UP) lift = System.nanoTime();
      event.recycle();
    }
    System.out.println("LIFT " + lift + " late " + late + " ms, " + moves + " moves");
  }

  private static Object input() throws Exception {
    try {
      return Class.forName("android.hardware.input.InputManagerGlobal").getMethod("getInstance").invoke(null);
    } catch (ClassNotFoundException before34) {
      return Class.forName("android.hardware.input.InputManager").getMethod("getInstance").invoke(null);
    }
  }
}
