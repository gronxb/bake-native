// Never merged. A hand and an eye for one program: port-walk.mjs writes one JSON object per line, this answers each with
// one line. The same words as port-drive.swift. Only for a hosted Windows, where nobody uses the screen or the mouse.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public static class PortDrive
{
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Key { public ushort code, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Key key; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Either of; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
    delegate bool Each(IntPtr window, IntPtr state);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr state);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);

    static uint pid;
    static List<AutomationElement> nodes = new List<AutomationElement>();

    static IntPtr Main_()
    {
        IntPtr found = IntPtr.Zero; long largest = 0;
        EnumWindows((window, state) =>
        {
            uint owner; Rect r;
            GetWindowThreadProcessId(window, out owner);
            if (owner != pid || !IsWindowVisible(window) || !GetWindowRect(window, out r)) return true;
            long area = (long)(r.right - r.left) * (r.bottom - r.top);
            if (area > largest) { largest = area; found = window; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static void Send(params Input[] inputs) { SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))); Thread.Sleep(12); }
    static Input Button(uint flags, int data) { var i = new Input { type = 0 }; i.of.mouse = new Mouse { flags = flags, data = unchecked((uint)data) }; return i; }
    static Input Stroke(ushort code, ushort scan, uint flags) { var i = new Input { type = 1 }; i.of.key = new Key { code = code, scan = scan, flags = flags }; return i; }

    static Dictionary<string, object> Tree()
    {
        nodes.Clear();
        var list = new List<object>();
        var window = Main_();
        if (window == IntPtr.Zero) return Say("nodes", list);
        var cache = new CacheRequest { TreeScope = TreeScope.Element };
        foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsEnabledProperty, AutomationElement.HasKeyboardFocusProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty, ValuePattern.ValueProperty }) cache.Add(p);
        cache.Add(ValuePattern.Pattern);
        using (cache.Activate())
            foreach (AutomationElement e in AutomationElement.FromHandle(window).FindAll(TreeScope.Subtree, Condition.TrueCondition))
            {
                var c = e.Cached; var box = c.BoundingRectangle; object value;
                var node = new Dictionary<string, object> {
                    { "i", nodes.Count }, { "role", c.ControlType.ProgrammaticName.Replace("ControlType.", "") }, { "title", c.Name },
                    { "enabled", c.IsEnabled }, { "focused", c.HasKeyboardFocus }, { "offscreen", c.IsOffscreen },
                    { "x", box.IsEmpty ? 0 : box.X }, { "y", box.IsEmpty ? 0 : box.Y }, { "w", box.IsEmpty ? 0 : box.Width }, { "h", box.IsEmpty ? 0 : box.Height } };
                if (e.TryGetCachedPattern(ValuePattern.Pattern, out value)) node["value"] = ((ValuePattern)value).Cached.Value;
                nodes.Add(e); list.Add(node);
            }
        return Say("nodes", list);
    }

    static Dictionary<string, object> Say(string name, object value) { return new Dictionary<string, object> { { name, value } }; }

    static Dictionary<string, object> Press(int i)
    {
        object p; var e = nodes[i];
        if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) ((InvokePattern)p).Invoke();
        else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) ((TogglePattern)p).Toggle();
        else if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) ((SelectionItemPattern)p).Select();
        else if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) ((ExpandCollapsePattern)p).Expand();
        else return Say("error", "nothing to press");
        return Say("code", 0);
    }

    static Dictionary<string, object> Read(string file)
    {
        // The window from the screen, as it is seen, not as the program draws it for a printer.
        Rect r; GetWindowRect(Main_(), out r);
        int w = r.right - r.left, h = r.bottom - r.top;
        using (var picture = new Bitmap(w, h, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(picture)) g.CopyFromScreen(r.left, r.top, 0, 0, new Size(w, h));
            var data = picture.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            var pixels = new int[w * h]; Marshal.Copy(data.Scan0, pixels, 0, pixels.Length); picture.UnlockBits(data);
            var count = new Dictionary<int, int>(); int most = 0, times = 0;
            foreach (var pixel in pixels) { int n; count.TryGetValue(pixel & 0xffffff, out n); count[pixel & 0xffffff] = ++n; if (n > times) { times = n; most = pixel & 0xffffff; } }
            return new Dictionary<string, object> { { "w", w }, { "h", h }, { "colours", count.Count }, { "most", "#" + most.ToString("x6") }, { "share", (double)times / pixels.Length } };
        }
    }

    static Dictionary<string, object> Answer(Dictionary<string, object> ask)
    {
        Func<string, int> number = name => ask.ContainsKey(name) ? (int)Math.Round(Convert.ToDouble(ask[name])) : 0;
        Func<string, bool> yes = name => ask.ContainsKey(name) && (bool)ask[name];
        switch ((string)ask["do"])
        {
            case "allowed": return new Dictionary<string, object> { { "pictures", true }, { "controls", true } };
            case "front": 
                // Windows gives the front only to a program that has just had an input: an Alt of its own is one.
                if (GetForegroundWindow() != Main_()) { Send(Stroke(0x12, 0, 0), Stroke(0x12, 0, 2)); SetForegroundWindow(Main_()); Thread.Sleep(300); }
                return new Dictionary<string, object> { { "ok", GetForegroundWindow() == Main_() }, { "screen", GetSystemMetrics(0) + "x" + GetSystemMetrics(1) } };
            case "tree": return Tree();
            case "press": return Press(number("i"));
            case "click":
                SetCursorPos(number("x") - 1, number("y")); Thread.Sleep(20); SetCursorPos(number("x"), number("y"));
                Send(Button(1, 0));
                Send(Button(yes("right") ? 8u : 2u, 0)); Thread.Sleep(ask.ContainsKey("hold") ? number("hold") : 40); Send(Button(yes("right") ? 16u : 4u, 0));
                return Say("ok", true);
            case "drag":
                // The left button down at x, y, then sideways to tx in small steps, as a hand moves.
                SetCursorPos(number("x"), number("y")); Send(Button(1, 0)); Send(Button(2, 0)); Thread.Sleep(60);
                for (int step = 1; step <= 20; step++) { SetCursorPos(number("x") + (number("tx") - number("x")) * step / 20, number("y")); Send(Button(1, 0)); Thread.Sleep(16); }
                Thread.Sleep(150); Send(Button(4, 0));
                return Say("ok", true);
            case "type":
                foreach (var c in (string)ask["text"]) Send(Stroke(0, c, 4), Stroke(0, c, 6));
                return Say("ok", true);
            case "key":
                if (yes("command")) Send(Stroke(0x11, 0, 0));
                if (yes("shift")) Send(Stroke(0x10, 0, 0));
                Send(Stroke((ushort)number("code"), 0, 0), Stroke((ushort)number("code"), 0, 2));
                if (yes("shift")) Send(Stroke(0x10, 0, 2));
                if (yes("command")) Send(Stroke(0x11, 0, 2));
                return Say("ok", true);
            case "wheel": SetCursorPos(number("x"), number("y")); Send(Button(0x800, number("by"))); return Say("ok", true);
            case "windows":
                var window = Main_(); if (window == IntPtr.Zero) return Say("windows", new object[0]);
                Rect r; GetWindowRect(window, out r); var title = new StringBuilder(200); GetWindowText(window, title, 200);
                return Say("windows", new object[] { new Dictionary<string, object> { { "id", window.ToInt64() }, { "x", r.left }, { "y", r.top }, { "w", r.right - r.left }, { "h", r.bottom - r.top }, { "title", title.ToString() } } });
            case "size": return Say("ok", SetWindowPos(Main_(), IntPtr.Zero, 20, 20, number("w"), number("h"), 0x14));
            case "read": return Read(null);
            default: return Say("error", "unknown");
        }
    }

    public static int Main(string[] args)
    {
        if (Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted") { Console.WriteLine("only on a hosted runner"); return 9; }
        pid = uint.Parse(args[0]);
        SetProcessDPIAware();
        Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
        var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        for (string line; (line = Console.ReadLine()) != null;)
        {
            Dictionary<string, object> said;
            try { said = Answer(json.Deserialize<Dictionary<string, object>>(line)); }
            catch (Exception error) { said = Say("error", error.GetType().Name + ": " + error.Message); }
            Console.WriteLine(json.Serialize(said)); Console.Out.Flush();
        }
        return 0;
    }
}
