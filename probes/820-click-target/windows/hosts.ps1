# One line for each process named bakenative* on this PC: "host <pid> <name> <parent>,<its parent>,..." when it is first
# seen and "gone <pid>" when it has ended. "ready" follows the first look. It looks twice a second.
$seen = @{}
$first = $true
while ($true) {
  $now = @{}
  foreach ($p in [Diagnostics.Process]::GetProcesses()) { if ($p.ProcessName -like 'bakenative*') { $now[$p.Id] = $p.ProcessName }; $p.Dispose() }
  foreach ($id in $now.Keys) {
    if ($seen.ContainsKey($id)) { continue }
    $parents = @(); $at = $id
    while ($at -and $parents.Count -lt 20) {
      $at = (Get-CimInstance Win32_Process -Filter "ProcessId=$at" -Property ParentProcessId).ParentProcessId
      if ($at -and $parents -notcontains $at) { $parents += $at } else { break }
    }
    [Console]::Out.WriteLine("host $id $($now[$id]) $($parents -join ',')")
  }
  foreach ($id in $seen.Keys) { if (-not $now.ContainsKey($id)) { [Console]::Out.WriteLine("gone $id") } }
  if ($first) { [Console]::Out.WriteLine('ready'); $first = $false }
  [Console]::Out.Flush()
  $seen = $now
  Start-Sleep -Milliseconds 500
}
