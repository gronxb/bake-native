# As quiet.ps1, with the usual idle limit of 75 %: for the second judged run of #1049.
# Is the PC quiet enough to measure? Three times in a row: at least 75 % idle, and no process above 20 % of one core.
# T3 Code is the one named exception (the owner's audit allows it); its share is always printed. Only reads. Exit 0 = quiet, 3 = not quiet. `-Tries` samples of 5 s at most.
param([int]$Tries = 6, [switch]$ExceptTEWeb)
$cores = [Environment]::ProcessorCount; $good = 0; $pca = [int](Get-CimInstance Win32_Service -Filter "Name='PcaSvc'").ProcessId
function Read-Cpu { $h = @{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 } | ForEach-Object { $h[[int]$_.IDProcess] = @($_.Name, ($_.PercentProcessorTime / 1e7)) }; $h }
for ($i = 1; $i -le $Tries; $i++) {
  $idle0 = (Get-CimInstance Win32_PerfRawData_PerfOS_Processor -Filter "Name='_Total'"); $a = Read-Cpu; $w = [Diagnostics.Stopwatch]::StartNew()
  Start-Sleep 5
  $b = Read-Cpu; $s = $w.Elapsed.TotalSeconds; $idle1 = (Get-CimInstance Win32_PerfRawData_PerfOS_Processor -Filter "Name='_Total'")
  $idle = [math]::Round(100 * ($idle1.PercentIdleTime - $idle0.PercentIdleTime) / ($idle1.Timestamp_Sys100NS - $idle0.Timestamp_Sys100NS), 1)
  $busy = $b.Keys | Where-Object { $a.ContainsKey($_) -and $_ -ne $PID } | ForEach-Object { [pscustomobject]@{ Id = $_; Name = $b[$_][0]; Core = [math]::Round(100 * ($b[$_][1] - $a[$_][1]) / $s) } } | Where-Object { $_.Core -gt 20 -and $_.Id -ne $pca -and $_.Name -notlike 'T3 Code*' -and -not ($ExceptTEWeb -and $_.Name -like 'TEWeb*') } | Sort-Object Core -Descending
  if ($idle -ge 75 -and -not $busy) { $good++ } else { $good = 0 }
  "$(Get-Date -Format HH:mm:ss) idle $idle % of $cores; above 20 % of a core: $(($busy | Select-Object -First 6 | ForEach-Object { "$($_.Name) $($_.Id) $($_.Core) %" }) -join ', '); T3 Code $([math]::Round(($b.Keys | Where-Object { $a.ContainsKey($_) -and $b[$_][0] -like 'T3 Code*' } | ForEach-Object { 100 * ($b[$_][1] - $a[$_][1]) / $s } | Measure-Object -Sum).Sum)) % of a core; PcaSvc ($pca) $(if ($pca -and $a.ContainsKey($pca) -and $b.ContainsKey($pca)) { [math]::Round(100 * ($b[$pca][1] - $a[$pca][1]) / $s) } else { 'none' }) %; good in a row $good"
  if ($good -ge 3) { 'QUIET'; exit 0 }
}
'NOT QUIET'; exit 3
