# Runs part 1 on the phone. ONLY while the coordinator has handed the phone over.
#   run.ps1 -Abi arm64-v8a -Serial <serial>
param([Parameter(Mandatory)]$Abi, [Parameter(Mandatory)]$Serial)
$out = Join-Path $PSScriptRoot "out\$Abi"
$dir = "/data/local/tmp/i505-exc-$Abi"
function Invoke-Phone { & adb -P 5037 -s $Serial @args }
try {
  Invoke-Phone shell "mkdir $dir" ; if ($LASTEXITCODE) { throw "$dir already exists or cannot be made" }
  $mine = $true
  foreach ($f in 'exc-main','libhost.so','libsecond.so','libcontrol.so','cases.hbc') { Invoke-Phone push "$out\$f" "$dir/$f" | Out-Null; if ($LASTEXITCODE) { throw "push $f" } }
  Invoke-Phone shell "chmod 755 $dir/exc-main"
  foreach ($second in 'libsecond.so','libcontrol.so') {
    "== $Abi $second"
    Invoke-Phone shell "cd $dir && LD_LIBRARY_PATH=$dir ./exc-main ./libhost.so ./$second ./cases.hbc; echo exit `$?"
  }
} finally {
  if ($mine) { Invoke-Phone shell "rm -r $dir"; Invoke-Phone shell "ls -d $dir 2>&1" }
}
