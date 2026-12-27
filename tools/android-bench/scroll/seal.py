"""Freeze local inputs after the approved builds, before a device is requested."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile


def digest(content):
    return hashlib.sha256(content).hexdigest()


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def seal(folder, base, head, main):
    root = Path(__file__).resolve().parent

    def git(*args):
        return subprocess.check_output(['git', *args], cwd=root, text=True).strip()

    require(not git('status', '--porcelain') and git('rev-parse', 'HEAD') == head, 'need the clean kit commit')
    for sha in (main, head, base):
        require(re.fullmatch('[a-f0-9]{40}', sha), 'use full commit ids')
    require(git('rev-parse', base + '^') == head, 'the direct-call control must be a child of the kit')
    require(git('merge-base', main, head) == main, 'unexpected main')
    reference = None
    signer = None
    hashes = {}
    for side in ('base', 'control', 'plant', 'head'):
        apk = folder / (side + '.apk')
        commit = (folder / (side + '.commit')).read_text().strip()
        require(commit == (head if side == 'head' else base), 'build provenance mismatch')
        certs = subprocess.check_output([os.environ['APKSIGNER'], 'verify', '--print-certs', apk], text=True)
        digests = re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$', certs, re.M)
        require(len(digests) == 1, 'need exactly one signer')
        if signer is None:
            signer = digests[0]
        require(digests[0] == signer, 'different APK signer')
        info = subprocess.check_output([os.environ['AAPT2'], 'dump', 'badging', apk], text=True)
        require("package: name='com.bakenative.examples.brownfield." + side + "'" in info, 'wrong app id')
        fields = [line.strip() for line in info.splitlines()]
        require([s for s in fields if s.startswith('native-code:')] == ["native-code: 'arm64-v8a'"], 'wrong architecture')
        require("minSdkVersion:'28'" in fields and "targetSdkVersion:'36'" in fields, 'unexpected SDK levels')
        tree = subprocess.check_output([os.environ['AAPT2'], 'dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], text=True)
        require(set(re.findall(r'scroll-source:([a-f0-9]{40})', tree)) == {commit}, 'signed revision mismatch')
        hashes[side] = digest(apk.read_bytes())
        with ZipFile(apk) as archive:
            require(len(set(archive.namelist())) == len(archive.namelist()), 'duplicate archive member')
            require(archive.getinfo('assets/react/scroll-bench/app.hbc').file_size > 0, 'empty React benchmark')
            require(json.loads(archive.read('assets/react/build.json'))['commit'] == git('rev-parse', '--short=8', head),
                    'shared React bundle must come from clean B')
            files = {path: digest(archive.read(path)) for path in sorted(archive.namelist())
                     if path.startswith(('assets/', 'lib/')) and not path.endswith('/')}
        require({p.split('/')[1] for p in files if p.startswith('lib/')} == {'arm64-v8a'}, 'wrong native library ABI')
        require('lib/arm64-v8a/libbakenative.so' in files, 'missing runtime')
        if reference is None:
            reference = files
        require(files == reference, 'different native libraries or assets')
    beside = Path(os.environ['BESIDE'])
    files = [root / name for name in ('run.mjs', 'sample.mjs', 'compare.mjs', 'protocol.txt', 'seal.py', 'supervise.py', 'evidence.mjs', 'watchdog.mjs')]
    files += [beside, beside.with_name('host-processes.mjs'), beside.with_name('host-processes.txt'),
              Path(os.environ['MACHINE']), Path(os.environ['LANES'])]
    for path in files:
        hashes[path.name] = digest(path.read_bytes())
    # Names and local contents of the machine policy never enter the public report.
    data = dict(main=main, head=head, base=base, hashes=hashes, signerSha256=signer,
                commonAssetsAndLibraries=digest(json.dumps(reference, sort_keys=True).encode()))
    path = folder / 'sealed.json'
    with path.open('x') as stream:
        json.dump(data, stream, indent=2, sort_keys=True)
    print('Input seal SHA-256', digest(path.read_bytes()))


if __name__ == '__main__':
    os.umask(0o077)
    seal(Path(sys.argv[1]), *sys.argv[2:])
