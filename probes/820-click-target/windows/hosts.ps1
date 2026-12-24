# One line for each process named bakenative* on this PC: "host <pid> <name> <parent>,<its parent>,..." when it is first
# seen and "gone <pid>" when it has ended. "ready" follows the first look. It looks every 50 ms. Names and parents come
# from one snapshot of Windows, so a host that ends right after it still has its parents.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public static class Hosts {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Entry {
    public uint size, usage, pid; public IntPtr heap; public uint module, threads, parent; public int priority; public uint flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string exe;
  }
  [DllImport("kernel32", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref Entry entry);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
  static void Say(string line) { Console.Out.WriteLine(line); Console.Out.Flush(); }
  public static void Watch() {
    var seen = new HashSet<uint>();
    for (bool first = true; ; first = false) {
      var parents = new Dictionary<uint, uint>();
      var now = new Dictionary<uint, string>();
      var snapshot = CreateToolhelp32Snapshot(2, 0);
      if (snapshot == new IntPtr(-1)) throw new System.ComponentModel.Win32Exception();
      var entry = new Entry { size = (uint)Marshal.SizeOf(typeof(Entry)) };
      for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) {
        parents[entry.pid] = entry.parent;
        if (entry.exe.StartsWith("bakenative", StringComparison.OrdinalIgnoreCase)) now[entry.pid] = System.IO.Path.GetFileNameWithoutExtension(entry.exe).Replace(' ', '_');
      }
      CloseHandle(snapshot);
      seen.RemoveWhere(pid => { if (now.ContainsKey(pid)) return false; Say("gone " + pid); return true; });
      foreach (var host in now) {
        if (!seen.Add(host.Key)) continue;
        var chain = new List<uint>();
        for (uint at = host.Key; parents.TryGetValue(at, out at) && at != 0 && !chain.Contains(at);) chain.Add(at);
        Say("host " + host.Key + " " + host.Value + " " + string.Join(",", chain));
      }
      if (first) Say("ready");
      Thread.Sleep(50);
    }
  }
}
'@
[Hosts]::Watch()
