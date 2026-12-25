<#
.SYNOPSIS
  Builds Hermes + BakeNative's C++ bridge for Windows (MSVC), the Windows counterpart of
  tools/build-hermes (the macOS SwiftPM plugin behind `pnpm hermes`).

.DESCRIPTION
  Uses the same pinned Hermes commit as Plugins/BuildHermes/plugin.swift (read from it), so
  bytecode baked by either hermesc runs on either VM. Writes native/hermes/artifacts/windows/<arch>/:
    hermesvm.dll, hermesvm.lib      the VM (import lib)
    hermesc.exe                     host bytecode compiler
    bakenative_hermes.dll, .lib        HermesBridge + BakeNativeHermes: the C ABI of bakenative_hermes.h
    bakenative_hermes_smoke.exe        C smoke test (run at the end unless -SkipSmoke)
    bakenative_views_smoke.exe         C++ smoke of generated view glue (BakeNativeViews.h), same
    include\{jsi,hermes}            headers, lib\jsi.lib (JSI out-of-line code for C++ consumers)

  Needs MSVC (cl, link), cmake, ninja, git and a Python 3 on PATH or via -Python. Run it from a
  shell where the MSVC environment is set up (Developer PowerShell, or a portable toolchain's
  env script), not from Git Bash (its link.exe shadows MSVC's).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\build-hermes\windows.ps1 -BuildRoot D:\build\hermes
#>
param(
  # Where the Hermes checkout and build trees go (default: <repo>\vendor, like the macOS build).
  [string]$BuildRoot = $(if ($env:BAKE_HERMES_BUILD_ROOT) { $env:BAKE_HERMES_BUILD_ROOT } else { '' }),
  [string]$Sha = '',
  [string]$Python = '',
  [ValidateSet('x64')] [string]$Arch = 'x64',
  [string]$BuildType = 'MinSizeRel',
  [int]$Jobs = [Environment]::ProcessorCount,
  [switch]$SkipSmoke
)
$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$root = (Resolve-Path (Join-Path $here '..\..')).Path
if (-not $BuildRoot) { $BuildRoot = Join-Path $root 'vendor' }
$src = Join-Path $BuildRoot 'hermes'
$hermesBuild = Join-Path $BuildRoot "build\windows-$Arch"
$bridgeBuild = Join-Path $BuildRoot "build\windows-$Arch-bridge"
$out = Join-Path $root "native\hermes\artifacts\windows\$Arch"

function Invoke-Native([string]$exe, [string[]]$arguments) {
  Write-Host "+ $exe $($arguments -join ' ')" -ForegroundColor DarkGray
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}

function Format-Size([string]$path) {
  $n = (Get-Item $path).Length
  '{0,-26} {1,10:N0} bytes ({2:N2} MB)' -f (Split-Path $path -Leaf), $n, ($n / 1MB)
}

# --- Tools -----------------------------------------------------------------------------------
# No MSVC on PATH (e.g. `pnpm hermes` from a plain shell): dot-source $env:BAKE_MSVC_ENV (a script
# like a portable toolchain's env.ps1), else enter the newest Visual Studio's x64 dev shell.
if (-not (Get-Command cl -ErrorAction SilentlyContinue)) {
  if ($env:BAKE_MSVC_ENV -and (Test-Path $env:BAKE_MSVC_ENV)) {
    Write-Host "==> MSVC environment: $env:BAKE_MSVC_ENV"
    . $env:BAKE_MSVC_ENV
  } else {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (Test-Path $vswhere) {
      $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
      if ($vs) {
        Write-Host "==> MSVC environment: $vs"
        Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
        Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64' | Out-Null
      }
    }
  }
}
foreach ($tool in 'cl', 'link', 'cmake', 'ninja', 'git') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "$tool not found on PATH: run from an MSVC developer environment (cl, link, cmake, ninja, git)"
  }
}
$link = (Get-Command link).Source
if ($link -match '\\(usr|Git)\\') { throw "link.exe resolves to $link (Git's), not MSVC's; fix PATH" }

# Hermes' CMake requires Python 3 (the WindowsApps alias that opens the Store does not count).
if (-not $Python -and $env:BAKE_PYTHON) { $Python = $env:BAKE_PYTHON }
if (-not $Python) {
  foreach ($candidate in @('python', 'python3')) {
    $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -notmatch 'WindowsApps') { $Python = $cmd.Source; break }
  }
}
if (-not $Python -and (Get-Command py -ErrorAction SilentlyContinue)) {
  # The py launcher: ask it for the real interpreter path (CMake needs an executable).
  $Python = (& py -3 -c 'import sys; print(sys.executable)' 2>$null)
}
if (-not $Python -or -not (Test-Path $Python)) { throw 'Python 3 not found: pass -Python <path\to\python.exe>' }

# --- 1. Hermes source at the pinned commit (same one as the macOS build) -------------------------
if (-not $Sha) {
  $plugin = Get-Content (Join-Path $here 'Plugins\BuildHermes\plugin.swift') -Raw
  if ($plugin -notmatch 'pinnedSHA\s*=\s*"([0-9a-f]{40})"') { throw 'pinnedSHA not found in plugin.swift' }
  $Sha = $Matches[1]
}
New-Item -ItemType Directory -Force $BuildRoot | Out-Null
if (-not (Test-Path (Join-Path $src '.git'))) {
  Invoke-Native git @('init', '-q', $src)
  Invoke-Native git @('-C', $src, 'remote', 'add', 'origin', 'https://github.com/facebook/hermes.git')
}
$head = try { (& git -C $src rev-parse HEAD 2>$null) } catch { '' }  # empty repo: no HEAD yet
if ($head -ne $Sha) {
  Invoke-Native git @('-C', $src, 'fetch', '-q', '--depth', '1', 'origin', $Sha)
  Invoke-Native git @('-C', $src, '-c', 'core.autocrlf=false', 'checkout', '-q', '--detach', 'FETCH_HEAD')
}
$version = (Get-Content (Join-Path $src 'npm\hermes-compiler\package.json') -Raw | ConvertFrom-Json).version
Write-Host "==> Hermes $Sha ($version)"
# Intl: BakeNative's backend over icu.dll (tools/build-hermes/intl, docs/design/hermes-intl.md).
# Hermes' CMake builds only its Apple and Android backends, so a branch for ours goes in first.
Invoke-Native node @((Join-Path $here 'intl\hermes-cmake.ts'), $src)
$intl = (Join-Path $here 'intl') -replace '\\', '/'
$intlHeaders = (Join-Path $root 'native\rust\schema\generated\c') -replace '\\', '/'

# --- 2. hermesc + hermesvm.dll + jsi.lib (one tree: host == target on Windows x64) ----------------
# Flags mirror plugin.swift's framework build (Intl on: there with Foundation, here with
# icu.dll through tools/build-hermes/intl), except:
#   HERMES_ENABLE_NAPI=OFF  its node-api test addons give two targets the same .lib under Ninja;
#                           NAPI is unused by the JSI bridge and does not affect the compiler.
$srcCMake = $src -replace '\\', '/'
$t0 = Get-Date
Invoke-Native cmake @(
  '-G', 'Ninja', '-S', $src, '-B', $hermesBuild,
  "-DCMAKE_BUILD_TYPE=$BuildType",
  # Hermes sources are UTF-8; without /utf-8, cl reads them in the system code page (e.g. 949),
  # which warns (C4819) and can mangle non-ASCII literals.
  # (CMake's MSVC defaults plus /utf-8, spelled out so a reconfigure keeps them.)
  '-DCMAKE_C_FLAGS=/DWIN32 /D_WINDOWS /utf-8', '-DCMAKE_CXX_FLAGS=/DWIN32 /D_WINDOWS /EHsc /utf-8',
  "-DPython_EXECUTABLE=$($Python -replace '\\', '/')",
  '-DHERMES_BUILD_SHARED_JSI=OFF',
  '-DHERMES_ENABLE_DEBUGGER=OFF',
  '-DHERMES_ENABLE_INTL=ON',
  "-DHERMES_INTL_BACKEND_SOURCES=$intl/PlatformIntlBake.cpp;$intl/bake_intl_windows.cpp",
  "-DHERMES_INTL_BACKEND_INCLUDE=$intl;$intlHeaders",
  '-DHERMES_ENABLE_NAPI=OFF',
  '-DHERMES_ENABLE_TEST_SUITE=OFF',
  '-DHERMES_ENABLE_LIBFUZZER=OFF',
  '-DHERMES_ENABLE_FUZZILLI=OFF',
  "-DJSI_DIR=$srcCMake/API/jsi",
  "-DHERMES_RELEASE_VERSION=$version"
)
Invoke-Native cmake @('--build', $hermesBuild, '--target', 'hermesc', 'hermesvm', 'jsi', '-j', "$Jobs")
Write-Host "==> Hermes built in $([int]((Get-Date) - $t0).TotalSeconds)s"

# --- 3. Stage Hermes outputs + headers (artifacts.new, swapped in at the end) ---------------------
$staging = "$out.new"
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
New-Item -ItemType Directory -Force (Join-Path $staging 'lib') | Out-Null
Copy-Item (Join-Path $hermesBuild 'bin\hermesc.exe') $staging
Copy-Item (Join-Path $hermesBuild 'lib\hermesvm.dll') $staging
Copy-Item (Join-Path $hermesBuild 'lib\hermesvm.lib') $staging
Copy-Item (Join-Path $hermesBuild 'jsi\jsi.lib') (Join-Path $staging 'lib')
foreach ($pair in @(@('API\jsi\jsi', 'include\jsi'), @('API\hermes', 'include\hermes'),
                    @('public\hermes\Public', 'include\hermes\Public'))) {
  $dst = Join-Path $staging $pair[1]
  New-Item -ItemType Directory -Force $dst | Out-Null
  Copy-Item (Join-Path $src "$($pair[0])\*.h") $dst
}

# --- 4. bakenative_hermes.dll (HermesBridge + C ABI) and the C smoke test ------------------------------
Invoke-Native cmake @(
  '-G', 'Ninja', '-S', (Join-Path $here 'windows'), '-B', $bridgeBuild,
  "-DCMAKE_BUILD_TYPE=$BuildType", "-DHERMES_OUT=$($staging -replace '\\', '/')"
)
Invoke-Native cmake @('--build', $bridgeBuild, '-j', "$Jobs")
foreach ($f in 'bakenative_hermes.dll', 'bakenative_hermes.lib', 'bakenative_hermes_smoke.exe', 'bakenative_views_smoke.exe') {
  Copy-Item (Join-Path $bridgeBuild $f) $staging
}

# --- 5. Swap in --------------------------------------------------------------------------------
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
Move-Item $staging $out
Write-Host "==> $out"
Format-Size (Join-Path $out 'hermesvm.dll')
Format-Size (Join-Path $out 'hermesc.exe')
Format-Size (Join-Path $out 'bakenative_hermes.dll')

# --- 6. Bytecode version + smoke test ------------------------------------------------------------
$hermesc = Join-Path $out 'hermesc.exe'
$hbcLine = (& $hermesc -version | Select-String 'HBC bytecode version').Line
$header = Get-Content (Join-Path $src 'include\hermes\BCGen\HBC\BytecodeVersion.h') -Raw
if ($header -notmatch 'BYTECODE_VERSION\s*=\s*(\d+)') { throw 'BYTECODE_VERSION not found' }
Write-Host "==> hermesc: $($hbcLine.Trim()); BytecodeVersion.h: $($Matches[1])"

if (-not $SkipSmoke) {
  Invoke-Native (Join-Path $bridgeBuild 'bakenative_intl_smoke.exe') @()
  $smokeDir = Join-Path $hermesBuild 'smoke'
  New-Item -ItemType Directory -Force $smokeDir | Out-Null
  $hbc = Join-Path $smokeDir 'smoke.hbc'
  Invoke-Native $hermesc @('-emit-binary', '-O', '-out', $hbc, (Join-Path $here 'windows\smoke\smoke.js'))
  Invoke-Native (Join-Path $out 'bakenative_hermes_smoke.exe') @($hbc)
  $viewsHbc = Join-Path $smokeDir 'views_smoke.hbc'
  Invoke-Native $hermesc @('-emit-binary', '-O', '-out', $viewsHbc, (Join-Path $here 'windows\smoke\views_smoke.js'))
  Invoke-Native (Join-Path $out 'bakenative_views_smoke.exe') @($viewsHbc)
}
