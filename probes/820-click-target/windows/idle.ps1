# One line every 200 ms: how long the PC has had no mouse or keyboard input, in ms.
Add-Type 'using System;using System.Runtime.InteropServices;public static class Idle{[StructLayout(LayoutKind.Sequential)]struct L{public uint s;public uint t;}[DllImport("user32.dll")]static extern bool GetLastInputInfo(ref L l);public static uint Ms(){var l=new L();l.s=8;GetLastInputInfo(ref l);return unchecked((uint)Environment.TickCount-l.t);}}'
while ($true) { [Console]::Out.WriteLine([Idle]::Ms()); [Console]::Out.Flush(); Start-Sleep -Milliseconds 200 }
