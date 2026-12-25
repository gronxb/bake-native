# front.ps1 -Flag <file> -Parent <pid>   Watches while the bench runs. Any key or pointer input at any time, or another window in front while <file>.armed exists
# (it exists in the gaps of the task DevDiskLRU, and the window that is in front at its beginning is the one that has to stay): it writes the file, ends the
# bench program (only field_bench.exe from this folder's programs) and ends. It writes a window's program and class, never its title. -Pretend: for a test, acts as if there was input.
param([string]$Flag,[int]$Parent,[switch]$Pretend,[switch]$Stub)
Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public static class F{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);[StructLayout(LayoutKind.Sequential)]struct L{public uint s;public uint t;}[DllImport("user32.dll")]static extern bool GetLastInputInfo(ref L l);[DllImport("kernel32.dll")]static extern uint GetTickCount();public static uint Input(){var l=new L();l.s=8;GetLastInputInfo(ref l);return l.t;}public static uint Age(){return unchecked(GetTickCount()-Input())/1000;}}'
function Name-Window($h){ if($h -eq [IntPtr]::Zero){ return 'no window' }; $p=0; $null=[F]::GetWindowThreadProcessId($h,[ref]$p); $s=New-Object Text.StringBuilder 200; $null=[F]::GetClassName($h,$s,200); "$((Get-Process -Id $p -EA SilentlyContinue).Name) $p, class $s" }
$first=[F]::GetForegroundWindow(); $was=Name-Window $first; $since=[F]::Input(); if($Pretend){ $since=$since-1 }
$armed=$null; Set-Content "$Flag.ready" "watching: $was, last input $([F]::Age()) s ago"
while(Get-Process -Id $Parent -EA SilentlyContinue){
  $h=[F]::GetForegroundWindow(); $why=$null; $gap=Get-Content "$Flag.armed" -EA SilentlyContinue
  if($gap -ne $armed){ $armed=$gap; if($gap){ $first=$h; $was=Name-Window $h; Set-Content "$Flag.on" $gap } }
  if([F]::Input() -ne $since){ $why='key or pointer input' }
  if($armed -and $h -ne $first){ $why="$(if($why){"$why, and "})the front window changed from [$was] to [$(Name-Window $h)], last input $([F]::Age()) s ago" }
  if($why){ Set-Content $Flag "$(Get-Date -f HH:mm:ss) $why"
    if(-not $Stub){ Get-Process field_bench -EA SilentlyContinue | ? { $_.Path -like "$PSScriptRoot\programs\*" } | Stop-Process -Force -Confirm:$false }; exit }
  Start-Sleep -Milliseconds 200 }
