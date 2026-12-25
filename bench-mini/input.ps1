# input.ps1   Prints the seconds since the last key or pointer input. Only reads.
Add-Type 'using System;using System.Runtime.InteropServices;public static class I{[StructLayout(LayoutKind.Sequential)]struct L{public uint s;public uint t;}[DllImport("user32.dll")]static extern bool GetLastInputInfo(ref L l);[DllImport("kernel32.dll")]static extern uint GetTickCount();public static uint S(){var l=new L();l.s=8;GetLastInputInfo(ref l);return unchecked(GetTickCount()-l.t)/1000;}}'
[I]::S()
