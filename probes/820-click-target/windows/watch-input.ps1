# One line for each mouse or key event of this PC: "device mouse" or "device key" (a real mouse or keyboard), or
# "program <kind>,<key>,<scan code>,<flags>,<UTC ms>,<extra info>" for an event that Windows marks as sent by a program.
# Of a person's input nothing else is read: no key, no button, no position.
Add-Type -ReferencedAssemblies System.Windows.Forms @'
using System; using System.Runtime.InteropServices; using System.Windows.Forms;
public static class WatchInput {
  delegate IntPtr Hook(int code, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Hook h, IntPtr mod, uint thread);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern void GetSystemTimePreciseAsFileTime(out long t);
  static Hook mouse, key;
  static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }
  static string Program(string kind, int code, int scan, int flags, long extra) {
    long t; GetSystemTimePreciseAsFileTime(out t);
    return "program " + kind + "," + code + "," + scan + "," + flags + "," + (t / 10000 - 11644473600000L) + "," + (ulong)extra;
  }
  public static void Run() {
    // The flags are the 4th int of the mouse struct (bit 0) and the 3rd of the key struct (bit 4).
    mouse = (c, w, l) => {
      if (c >= 0) Say((Marshal.ReadInt32(l, 12) & 1) != 0 ? Program("mouse", (int)w, 0, Marshal.ReadInt32(l, 12), Marshal.ReadInt64(l, 24)) : "device mouse");
      return CallNextHookEx(IntPtr.Zero, c, w, l);
    };
    key = (c, w, l) => {
      if (c >= 0) Say((Marshal.ReadInt32(l, 8) & 16) != 0
        ? Program(((int)w & 1) == 0 ? "key down" : "key up", Marshal.ReadInt32(l, 0), Marshal.ReadInt32(l, 4), Marshal.ReadInt32(l, 8), Marshal.ReadInt64(l, 16)) : "device key");
      return CallNextHookEx(IntPtr.Zero, c, w, l);
    };
    if (SetWindowsHookEx(14, mouse, IntPtr.Zero, 0) == IntPtr.Zero || SetWindowsHookEx(13, key, IntPtr.Zero, 0) == IntPtr.Zero) { Say("ERROR no hook"); return; }
    // The runner holds our standard input open. When it is gone, so are we.
    var parent = new System.Threading.Thread(() => { while (Console.In.ReadLine() != null) {} Environment.Exit(0); });
    parent.IsBackground = true; parent.Start();
    Say("ready"); Application.Run();
  }
  public static string Sample() { return Program("key down", 18, 56, 16, 0); }
}
'@
if ($args[0] -eq 'sample') { [WatchInput]::Sample(); exit }
[WatchInput]::Run()
