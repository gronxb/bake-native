"""Run both Android consumers in separate project directories on the hosted runner."""
from pathlib import Path
import os
import re
import shutil
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]


def failure(output):
    # Preserve every dependency and its requirement, including wrapped AGP diagnostics.
    body = output.partition("* What went wrong:")[2].partition("* Try:")[0] or output[-1500:]
    lines = " ".join(body.split())
    issues = re.findall(r"Dependency '[^']+' requires .*?(?= [0-9]+\. +Dependency |$)", lines)
    return " | ".join(issues) or lines


def check(agp, gradle):
    label = f"AGP={agp} Gradle={gradle} Kotlin=2.0.21 compileSdk=35 minSdk=28"
    metadata, abis = "not-run", "none"
    try:
        work = Path(os.environ["RUNNER_TEMP"]) / f"host-{agp}"
        host = work / "consumer"
        shutil.copytree(ROOT / "tests/android-host-versions", host)
        shutil.copytree(ROOT / "native/android/gradle/wrapper", work / "gradle/wrapper")
        shutil.copy2(ROOT / "native/android/gradlew", work / "gradlew")
        props = work / "gradle/wrapper/gradle-wrapper.properties"
        props.write_text(re.sub(r"(?m)^distributionUrl=.*$",
                                f"distributionUrl=https://services.gradle.org/distributions/gradle-{gradle}-bin.zip",
                                props.read_text()))
        command = ["bash", str(work / "gradlew"), "--no-daemon", "--console=plain",
                   f"-Pagp={agp}", f"-Pbakenative.maven={ROOT / 'build/maven'}",
                   "-Pbakenative.version=0.0.0-host", "-Pandroid.builder.sdkDownload=false",
                   "dependencies", "--configuration", "releaseRuntimeClasspath",
                   "checkReleaseAarMetadata", "compileReleaseKotlin", "assembleRelease"]
        result = subprocess.run(command, cwd=host, text=True, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=1200)
        print(result.stdout, flush=True)
        task = re.search(r"(?m)^> Task :checkReleaseAarMetadata(.*)$", result.stdout)
        if task:
            metadata = task[1].strip() or "passed"
        if result.returncode:
            raise RuntimeError(failure(result.stdout))
        if metadata != "passed":
            raise RuntimeError("No successful metadata check in a fresh project")
        out = host / "build/outputs"
        if not (out / "mapping/release/mapping.txt").stat().st_size:
            raise RuntimeError("R8 mapping is empty")
        apk, = (out / "apk/release").glob("*-release-unsigned.apk")
        with ZipFile(apk) as archive:
            abis = ",".join(sorted({p.split("/")[1] for p in archive.namelist()
                                    if p.startswith("lib/") and p.endswith(".so")})) or "none"
            if abis != "arm64-v8a,armeabi-v7a":
                raise RuntimeError("Unexpected runtime libraries")
            for abi in abis.split(","):
                if not archive.getinfo(f"lib/{abi}/libbakenative.so").file_size:
                    raise RuntimeError(f"Missing native payload for {abi}")
    except Exception as exc:
        verdict = "FAILED " + " ".join(str(exc).split())
    else:
        verdict = "passed"
    print(f"RESULT {label} checkReleaseAarMetadata={metadata} APK_ABIs={abis} {verdict}", flush=True)
    return verdict == "passed"


if __name__ == "__main__":
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("Hosted probe only")
    results = [check("8.6.1", "8.7"), check("8.12.0", "8.13")]
    raise SystemExit(0 if all(results) else 1)
