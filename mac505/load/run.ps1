# Runs step 2 on the phone. ONLY while the coordinator has handed the phone over. Changes no setting, installs nothing.
#   run.ps1 -Serial <serial> [-Pairs 30] [-Cpu 80]     (-Cpu: hexadecimal mask of the one core)
param([Parameter(Mandatory)]$Serial, $Pairs = 30, $Cpu = '80')
$out = "$PSScriptRoot\out\arm64-v8a"; $dir = '/data/local/tmp/i505-load'
function Invoke-Phone { & adb -P 5037 -s $Serial @args }
function Get-Heat { (Invoke-Phone shell dumpsys battery | Select-String 'temperature').Line.Trim() }
try {
  Invoke-Phone shell "mkdir $dir"; if ($LASTEXITCODE) { throw "$dir already exists or cannot be made" }
  $mine = $true
  foreach ($f in (@('load-main','libhost.so','libc1.so','libc10.so','libfile.so') | % { "$out\$_" }) + (@('data-1.bin','data-10.bin','prepare-1.js','prepare-10.js','pairs.sh') | % { "$PSScriptRoot\$_" })) {
    Invoke-Phone push $f "$dir/" | Out-Null; if ($LASTEXITCODE) { throw "push $f" }
  }
  Invoke-Phone shell "chmod 755 $dir/load-main"
  "before: $(Get-Heat)"
  Invoke-Phone shell "sh $dir/pairs.sh $dir $Pairs $Cpu" | Out-File "$PSScriptRoot\runs.txt" -Encoding ascii
  "after:  $(Get-Heat)"
  node "$PSScriptRoot\stats.ts" "$PSScriptRoot\runs.txt" $Pairs
} finally { if ($mine) { Invoke-Phone shell "rm -r $dir"; Invoke-Phone shell "ls -d $dir 2>&1" } }
