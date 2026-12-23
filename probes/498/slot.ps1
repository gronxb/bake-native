param([ValidateSet('android-red','android-green','android-full','gpui-red','gpui-green','gpui-full','field-red','field-green','text-plan','clean','all')] [string] $Phase='all')
$branch='test/498-read-rect'
$head='4a56799969dd43154692401c2f70e027f8a03b37'
# Rust arm64 timing uses the unchanged #489 commit_bench.rs at 4afbc2469d242f0572815217e543b3139db72970.
# Doc + bridge + packed batch only, default scale. Exclusive arm64 device.
# Pair 30 base/base first and 30 base/head for eligible rows. commit_bench compare base.txt head.txt.
# Calibration width >3 percentage points => cannot answer, no head comparison for that row.
# App arm64 timing is separate on Air via 2dbedc92e: 40 pairs each, two clocks/commit.
$arm64Base='31b367050'
# Fill in after the one rebase onto main with #441. Also set $branch, $head and $arm64Base ($arm64Base = $textBase).
$textBase=''   # the main commit that #498 is rebased on
$fieldRed=''   # plain merge plus 498-locale-test.patch, invalidate_environment still without clear_measurements
# Fixed on 2026-12-23, before any result on the rebased head. Do not change after the first run.
$textPlan=[ordered]@{
    'Base / head'='$textBase / $head. Base against base first, then base against head. Every planned run counts.'
    'Rule'='3% limit on the median. Pass needs a base-against-base 95% range of at most 3 points. Wider: cannot prove.'
    'Core, Mac mini, 40 + 40 pairs'='text-edit-2.625x, idle-commit-after-text-1x, idle-commit-after-text-2.625x, idle-commit-after-text-3x, color-2.625x, balance-five-words'
    'Core, context only'='The same program also prints idle-commit-after-scroll-* and scroll-edit-2.625x. The draft keeps their 4a5679996 rows.'
    'iOS simulator, batch 400, 40 + 40 pairs'='one, all, flex'
    'Android arm64, commit_bench, 30 + 30 pairs'='the text rows and scroll-offset, first measurement, so on the rebased head only'
    'Pixels, base and head'='app-inline; the five #514 multiline cases; a screen with default-width text inputs; iOS 2x to 3x and macOS 2x to 1x and 1x to 2x, each against a fresh start; Android scale change against a fresh start'
    'Not repeated'='rows without text; each keeps its number and is labelled with its commit'
}
$arm64Pairs=30
$root='C:\scratch\worktrees\bake-native-450-device-px'
$run=$PSScriptRoot
if ($Phase -eq 'text-plan') {$textPlan.GetEnumerator() | ForEach-Object {"$($_.Key): $($_.Value)"}; return}
if ($Phase -ne 'clean' -and !($textBase -and $fieldRed)) {throw 'Rebase first, then set branch, head, arm64Base, textBase and fieldRed'}
Set-Location -LiteralPath $root
if ((git branch --show-current) -ne $branch -or (git rev-parse HEAD) -ne $head -or (git status --porcelain)) {throw 'Expected clean production branch at recorded SHA'}
function Assert-BakeCapacity {
    $free=(Get-PSDrive C).Free/1GB
    $busy=@(Get-Process | Where-Object ProcessName -Match 'cargo|rustc|gradle|qemu')
    $busy+=@(Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object CommandLine -Match 'gradle')
    $local=Test-Path -LiteralPath "$root\native\rust\target"
    Write-Output "C free=$free GB competing=$($busy.Count) local target=$local"
    if ($free -lt 42 -or $local -or $busy.Count) {throw 'Disk, contention or local target guard'}
}
function Set-BakeTestRevision([string] $revision) {
    if (git status --porcelain) {throw 'Unexpected changes; leaving checkout alone'}
    if ($revision -eq $head) {git switch $branch} else {git switch --detach $revision}
    if ($LASTEXITCODE -ne 0 -or !(git rev-parse HEAD).StartsWith($revision)) {throw 'Unexpected SHA'}
    git rev-parse HEAD
}
function Invoke-BakeGradle([string] $label,[string[]] $tasks,[bool] $red=$false) {
    Assert-BakeCapacity
    $log="$run\$label.log"
    $start=Get-Date
    Push-Location -LiteralPath "$root\native\android"
    try {
        Write-Output "$start $label $tasks"
        & .\gradlew.bat --no-daemon --no-configuration-cache --max-workers=4 --console=plain --project-cache-dir "$run\gradle-project" --init-script "$run\output.gradle" '-Pkotlin.compiler.execution.strategy=in-process' @tasks *> $log
        $rc=$LASTEXITCODE
    } finally { Pop-Location }
    Get-Content $log -Tail 12
    Write-Output "$label status=$rc elapsed=$((Get-Date)-$start)"
    if (($tasks -join ' ') -match 'testDebugUnitTest') {
        $report="$run\android\bakenative\test-results\testDebugUnitTest"
        $xmls=Get-ChildItem -LiteralPath $report -Filter 'TEST-*.xml' -ErrorAction SilentlyContinue
        if (!$xmls) {throw "$label reports missing"}
        $dest=New-Item -ItemType Directory -Force -Path "$run\$label-results"
        $total=0
        $failed=0
        $skipped=0
        foreach ($f in $xmls) {
            Copy-Item -LiteralPath $f.FullName -Destination $dest.FullName
            $suite=([xml](Get-Content -Raw -Encoding UTF8 -LiteralPath $f.FullName)).testsuite
            $total+=[int]$suite.tests
            $failed+=[int]$suite.failures+[int]$suite.errors
            $skipped+=[int]$suite.skipped
            foreach ($test in $suite.testcase) {
                if ($test.failure -or $test.error -or $suite.name -match 'BatchAllocationTest|HeaderViewportCommitTest') {
                    Write-Output "$($suite.name).$($test.name) $($test.failure.message) $($test.error.message)"
                }
            }
        }
        Write-Output "JVM $label tests=$total failures=$failed skipped=$skipped"
        if ($rc -and $red -and $failed -and (Select-String -Path $log -SimpleMatch 'tests completed')) {return}
    }
    if ($rc) {throw "$label failed: $log"}
}
function Invoke-BakeGpui([string]$label, [string[]]$arguments, [bool]$red=$false, [string]$package='bake-host-gpui') {
    Assert-BakeCapacity
    $env:CARGO_TARGET_DIR='C:\scratch\cargo-target-1'
    $env:CARGO_BUILD_BUILD_DIR="$run\build-gpui"
    $env:CARGO_BUILD_JOBS='4'
    $env:CARGO_INCREMENTAL='0'
    $env:CARGO_PROFILE_TEST_DEBUG='0'
    $env:BAKE_HERMES_ARTIFACTS='C:\scratch\android-hermes-artifacts'
    $env:Path="$env:BAKE_HERMES_ARTIFACTS\windows\x64;$env:Path"
    $build=$env:CARGO_BUILD_BUILD_DIR.Replace('\','/')
    $log="$run\$label.log"
    $start=Get-Date
    Push-Location -LiteralPath "$root\native\rust"
    try {
        Write-Output "$start $label $arguments"
        cargo test --config "build.build-dir='$build'" --target-dir C:\scratch\cargo-target-1 -p $package @arguments *> $log
        $rc=$LASTEXITCODE
    } finally {
        Pop-Location
        if (Test-Path "$root\native\rust\target") {throw 'Unexpected worktree target'}
    }
    Get-Content $log -Tail 15
    Write-Output "$label status=$rc elapsed=$((Get-Date)-$start) free=$((Get-PSDrive C).Free/1GB)"
    if ($rc -and $red -and (Select-String -Path $log -SimpleMatch 'test result: FAILED')) {return}
    if ($rc) {throw "$label failed: $log"}
}
# Removes only this lane's own build output. C:\scratch\cargo-target-1 belongs to a permanent slot and stays.
function Clear-BakeLaneOutput {
    $busy=@(Get-Process | Where-Object ProcessName -Match 'cargo|rustc')
    if ($busy.Count) {throw 'cargo or rustc is running'}
    foreach ($path in @("$run\build-gpui","$root\native\rust\target")) {
        if (!(Test-Path -LiteralPath $path)) {Write-Output "absent $path"; continue}
        if ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw "$path is a link"}
        Remove-Item -LiteralPath $path -Recurse -Force -Confirm:$false -ErrorAction Stop
        Write-Output "removed $path"
    }
    Write-Output "C free=$((Get-PSDrive C).Free/1GB) GB"
}
$header='com.bakenative.HeaderViewportCommitTest'
$focus=@(':bakenative:testDebugUnitTest','--tests',$header)
$gpu=@('--test','gpui_host_tests','gpui_resize','--','--nocapture','--test-threads=1')
if ($Phase -eq 'clean') {Clear-BakeLaneOutput; return}
try {
    if ($Phase -in @('android-red','all')) {
        Set-BakeTestRevision '75c1122e7'
        Invoke-BakeGradle 'android-red' $focus $true
        Set-BakeTestRevision 'e747ed084'
        Invoke-BakeGradle 'android-prepend-red' @(':bakenative:testDebugUnitTest','--tests',"$header.prependInTheDensityCommitKeepsTheSameRowsVisible") $true
        Set-BakeTestRevision '5499d79bf'
        Invoke-BakeGradle 'android-reload-red' @(':bakenative:testDebugUnitTest','--tests',"$header.reloadDuringAHoldClearsPageScrollButStillCommitsTheDensity",'--tests',"$header.aScrollBetweenTwoHeldDensityChangesBecomesTheNewAnchor") $true
        Set-BakeTestRevision $head
    }
    if ($Phase -in @('android-green','all')) {
        Invoke-BakeGradle 'android-green' $focus
        $file=Get-ChildItem "$run\android\bakenative" -File -Recurse -Filter BakeRootBindingsKt.class | Select-Object -First 1
        if (!$file) {throw 'Missing bytecode'}
        javap -p -c $file.FullName > "$run\bindings-bytecode.txt"
        if ($LASTEXITCODE) {throw 'javap failed'}
        $jni=((Get-Content "$run\bindings-bytecode.txt" -Raw) -split 'public static final ' | Where-Object { $_ -match '^long\[\] jniCommit\(' })
        $jni | Set-Content -Encoding UTF8 "$run\jniCommit.txt"
        if (!$jni -or $jni -match '\b(new|anewarray|newarray|invokedynamic)\b|Function[01]\.invoke') {throw 'Check jniCommit bytecode'}
    }
    if ($Phase -in @('android-full','all')) {
        Invoke-BakeGradle 'android-full' @(':bakenative:testDebugUnitTest',':bakenative:lint','--continue')
    }
    if ($Phase -in @('field-red','all')) {
        Set-BakeTestRevision $fieldRed
        Invoke-BakeGpui 'field-red' @('--test','text_field_width','--','--test-threads=1') $true 'bake-core'
        $failed=@(Select-String -Path "$run\field-red.log" -Pattern '^test (\S+) \.\.\. FAILED' | ForEach-Object {$_.Matches[0].Groups[1].Value})
        if (($failed -join ',') -ne 'a_locale_change_resizes_a_field_already_on_screen') {throw "Expected only the locale test to fail, got: $failed"}
        Set-BakeTestRevision $head
    }
    if ($Phase -in @('field-green','all')) {
        Invoke-BakeGpui 'field-green' @('--test','text_field_width','--test','text_field','--','--test-threads=1') $false 'bake-core'
    }
    if ($Phase -in @('gpui-red','all')) {
        Set-BakeTestRevision 'db555cfdd'
        Invoke-BakeGpui 'gpui-order-red' $gpu $true
        Set-BakeTestRevision '3f2d8d8b7'
        Invoke-BakeGpui 'gpui-red' @('--test','gpui_host_tests','resize::gpui_resize','--','--nocapture','--test-threads=1') $true
        Set-BakeTestRevision $head
    }
    if ($Phase -in @('gpui-green','all')) {Invoke-BakeGpui 'gpui-green' $gpu}
    if ($Phase -in @('gpui-full','all')) {Invoke-BakeGpui 'gpui-full' @('--no-fail-fast','--','--test-threads=1')}
} finally {
    if ((git branch --show-current) -ne $branch) {Set-BakeTestRevision $head}
    git status -sb
    Write-Output "local target=$(Test-Path "$root\native\rust\target")"
}

