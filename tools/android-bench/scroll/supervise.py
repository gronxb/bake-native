"""One authorized, unattended API 34 job. This is a watchdog, never a process sampler."""
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess as sp
import sys
import tempfile
import time
from urllib.parse import urlsplit


KIT = Path(__file__).resolve().parent
HOME = Path.home()
LOCK = HOME / '.disk-keeper/lock'
LEDGER = LOCK.parent / 'scroll-runs'
RECOVERY = LEDGER / 'recovery-required'
FARM = HOME / '.simlock/agent-device-farm.json'
HOLD = HOME / 'bn-evidence/timed-row'
APPS = ['base', 'control', 'plant', 'head']
STOP = 31000
START = STOP + 7200
TOTAL_SECONDS = 70 * 60
CLEANUP_SECONDS = 4 * 60
STARTED_MS = int(time.time() * 1000)
END = time.monotonic() + TOTAL_SECONDS


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def free():
    space = os.statvfs('/System/Volumes/Data')
    return space.f_bavail * space.f_frsize >> 20


def run(*args, timeout=12, env=None):
    left = END - time.monotonic()
    require(left > 0, 'time budget exhausted')
    return sp.check_output(args, timeout=min(timeout, left), env=env, stderr=sp.PIPE, text=True).strip()


def local(kind):
    return json.loads(run('simlock', 'list', '--' + kind))


class Job:
    def __init__(self, folder):
        self.folder = folder
        self.cancel = folder / 'CANCEL'
        self.id = secrets.token_hex(16)
        self.session = 'scroll-' + self.id
        self.lease_requested = False
        self.connected = False
        self.owns_folder = False
        self.device_ready = False
        self.cancelled = False
        self.failures = []
        self.resources = ExitStack()
        self.farm = json.loads(FARM.read_text())
        url = urlsplit(self.farm['daemonBaseUrl'])
        self.gateway = dict(os.environ, SIMLOCK_URL=url.scheme + '://' + url.netloc,
                            SIMLOCK_TOKEN=self.farm['daemonAuthToken'])

    def agent(self, *args, timeout=120):
        return run('agent-device', *args, '--session', self.session, timeout=timeout)

    def request(self, *args, timeout=30):
        return json.loads(run('simlock', *args, env=self.gateway, timeout=timeout))

    def check(self):
        require(not self.cancelled and not self.cancel.exists() and not HOLD.exists(), 'stop requested')
        require(LOCK.read_text() == self.session, 'lock changed')
        require(time.monotonic() < END - CLEANUP_SECONDS, 'deadline')
        require(free() > STOP, 'low disk')

    def interrupt(self, *_):
        self.cancelled = True
        if self.owns_folder:
            self.cancel.touch()

    def verify_worker(self):
        lease, = [row for row in local('leases') if row['id'] == self.id]
        require(lease['runId'] == self.session and lease['deviceId'] == self.device_id, 'wrong lease')
        device, = [row for row in local('devices') if row['id'] == self.device_id]
        names = [x for x in (device.get('address'), device['driverData'].get('serial')) if x]
        require(names and all(x == self.serial for x in names) and device['physical'] is False and
                device['spec']['platform'] == 'android', 'wrong emulator')
        port = int(json.loads((HOME / '.simlock/adb-server.json').read_text())['port'])
        require(self.socket == 'tcp:127.0.0.1:' + str(port), 'socket changed')

    def reserve(self):
        self.connected = True
        self.agent('connect', '--remote-config', FARM)
        self.check()
        self.lease_requested = True
        grant = self.request('lease', '--run', self.session, '--lease-id', self.id, '--timeout', '120s',
                             '--platform', 'android', '--os', '34', '--requires', 'macbook-air,agent-device',
                             '--detach', '--ttl', '70m', '--label', self.session, timeout=150)
        require(grant['lease']['id'] == self.id and grant['lease']['runId'] == self.session, 'wrong grant')
        self.device_id = grant['lease']['deviceId']
        device = grant['device']
        self.serial = device.get('address') or device['driverData']['serial']
        require(device.get('physical') is False and re.fullmatch(r'emulator-\d+', self.serial), 'wrong address')
        token = self.request('lease', 'handover', self.id)['secret']
        self.agent('disconnect')
        # Keep the handover credential out of arguments, the evidence directory and the runner environment.
        config = self.resources.enter_context(tempfile.NamedTemporaryFile(mode='w', suffix='.json'))
        json.dump(dict(self.farm, daemonAuthToken=token), config)
        config.flush()
        self.agent('connect', '--remote-config', config.name)
        opened = json.loads(self.agent('open', '--platform', 'android', '--no-test-ime', '--json'))['data']
        require(opened['serial'] == self.serial and opened['platform'] == 'android', 'session mismatch')
        self.socket = 'tcp:127.0.0.1:' + str(int(json.loads((HOME / '.simlock/adb-server.json').read_text())['port']))
        self.verify_worker()
        os.environ.update(ANDROID_SERIAL=self.serial, ADB_SERVER_SOCKET=self.socket,
                          E2E_ADB_SERVER_SOCKET=self.socket, LEASE_ID=self.id,
                          BENCH_LOCK=str(LOCK), BENCH_KEY=self.session, LEASE_STARTED_MS=str(STARTED_MS))
        self.check()
        self.environment()
        require(not self.present(), 'existing test packages')
        self.device_ready = True
        return self.measure()

    def environment(self):
        require('AC Power' in run('pmset', '-g', 'batt'), 'power')
        require(run('adb', 'shell', 'getprop', 'ro.build.version.sdk') == '34', 'wrong API')
        require(run('adb', 'shell', 'getprop', 'ro.product.cpu.abi') == 'arm64-v8a', 'wrong ABI')
        require(run('adb', 'shell', 'getprop', 'ro.kernel.qemu') == '1', 'physical device')
        require(run('adb', 'shell', 'settings', 'get', 'global', 'low_power') == '0', 'power saver')
        config = run('adb', 'shell', 'am', 'get-config').splitlines()[0]
        require(re.search(r'(?:^|-)notnight(?:-|$)', config), 'expected light theme')
        period = int(run('adb', 'shell', 'dumpsys', 'SurfaceFlinger', '--latency').splitlines()[0])
        require(abs(period - 16666667) < 100000, 'expected 60 Hz')

    def measure(self):
        self.check()
        with (self.folder / 'driver.log').open('x') as log:
            proc = sp.Popen(['node', KIT / 'run.mjs', self.folder], stdout=log, stderr=sp.STDOUT,
                            stdin=sp.DEVNULL, start_new_session=True)
            try:
                while proc.poll() is None:
                    self.check()
                    time.sleep(1)
                self.check()
                return proc.returncode
            finally:
                if proc.poll() is None:
                    self.cancel.touch()
                    try:
                        os.killpg(proc.pid, signal.SIGTERM)
                        proc.wait(timeout=35)
                    except sp.TimeoutExpired:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait(timeout=5)

    def present(self):
        packages = set(run('adb', 'shell', 'pm', 'list', 'packages').splitlines())
        return {name for name in APPS if 'package:com.bakenative.examples.brownfield.' + name in packages}

    def clean_apps(self):
        self.verify_worker()
        for side in self.present():
            name = 'com.bakenative.examples.brownfield.' + side
            path = run('adb', 'shell', 'pm', 'path', name).removeprefix('package:')
            require(re.fullmatch(r'/data/app/[A-Za-z0-9~+_=/.-]+/base.apk', path), 'ambiguous APK')
            require(run('adb', 'shell', 'sha256sum', path).split()[0] == self.seal['hashes'][side], 'changed APK')
            require('Success' in run('adb', 'uninstall', name, timeout=25), 'uninstall')
        require(not self.present(), 'test package remains')

    def release(self):
        released = self.request('release', '--run', self.session)
        require(all(x == self.id for x in released['leaseIds']), 'wrong release')
        require(not any(x.get('id') == self.id or x.get('runId') == self.session for x in local('leases')), 'lease remains')

    def finish(self, name, action):
        try:
            action()
        except Exception:
            self.failures.append(name)

    def execute(self):
        for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, self.interrupt)
        LEDGER.mkdir(mode=0o700, exist_ok=True)
        require(not RECOVERY.exists(), 'previous job requires manual cleanup')
        require(not HOLD.exists() and free() >= START and not local('leases'), 'slot unavailable')
        require(not any((self.folder / name).exists() for name in ('CANCEL', 'observations', 'session', 'driver.log', 'released.json')),
                'folder already used')
        sealed = (self.folder / 'sealed.json').read_bytes()
        seal_id = hashlib.sha256(sealed).hexdigest()
        require(seal_id == os.environ['APPROVED_SEAL'], 'unapproved seal')
        require(not (LEDGER / seal_id).exists(), 'this seal has already been used')
        self.seal = json.loads(sealed)
        require(hashlib.sha256(Path(__file__).read_bytes()).hexdigest() == self.seal['hashes']['supervise.py'], 'wrapper changed')
        helper = KIT / 'evidence.mjs'
        require(digest_file(helper) == self.seal['hashes']['evidence.mjs'], 'evidence code changed')
        with LOCK.open('x') as stream:
            stream.write(self.session)
        code = 78
        try:
            # Outside the evidence folder: moving that folder cannot enable a second campaign.
            run('node', helper, 'claim', LEDGER, self.folder, seal_id, self.session)
            with (self.folder / 'session').open('x') as stream:
                stream.write(self.session)
            self.owns_folder = True
            code = self.reserve()
        except Exception as error:
            self.cancel.touch()
            print('Job stopped:', type(error).__name__)
            code = 79
        finally:
            if self.device_ready:
                self.finish('packages', self.clean_apps)
                self.finish('power and display', self.environment)
            if self.connected:
                self.finish('close', lambda: self.agent('close', timeout=45))
                self.finish('disconnect', lambda: self.agent('disconnect', timeout=30))
            self.finish('temporary config', self.resources.close)
            if self.lease_requested:
                self.finish('release', self.release)
            if LOCK.exists() and LOCK.read_text() == self.session:
                LOCK.unlink()
        if time.monotonic() >= END:
            self.failures.append('cleanup deadline')
        if code == 78 and not self.failures and not self.cancelled and not self.cancel.exists():
            self.clear_recovery()
            print('Not started. Release verified.')
            return 78
        if self.failures or self.cancelled or self.cancel.exists() or code not in (0, 1, 2):
            self.cancel.touch()
            print('No table. Verify handoff:', ', '.join(self.failures) or 'interrupted or incomplete')
            return 79
        evidence = self.folder / 'observations'
        require((evidence / 'hashes.json').exists(), 'missing hash record')
        pending = (evidence / 'result.pending').exists()
        require(pending or (code == 2 and (evidence / 'stop.json').exists()), 'missing result')
        with (self.folder / 'released.json').open('x') as ready:
            json.dump(dict(code=code, freeMiB=free(), seal=os.environ['APPROVED_SEAL'],
                           hashes=digest_file(evidence / 'hashes.json')), ready)

        self.clear_recovery()
        if pending:
            run('node', helper, 'publish', LEDGER, self.folder, seal_id, self.session)
        return code

    def clear_recovery(self):
        require(not self.cancelled and not self.cancel.exists() and time.monotonic() < END, 'release interrupted')
        require(RECOVERY.read_text() == self.session, 'cleanup owner changed')
        RECOVERY.unlink()


if __name__ == '__main__':
    os.umask(0o077)
    require(sys.argv[1:] and len(sys.argv) == 3 and sys.argv[1] == '--approved-slot', 'expected --approved-slot FOLDER')
    for key in ('SIMLOCK_URL', 'SIMLOCK_TOKEN', 'ANDROID_SERIAL', 'ANDROID_ADB_SERVER_PORT',
                'ANDROID_ADB_SERVER_ADDRESS', 'ADB_SERVER_SOCKET', 'E2E_ADB_SERVER_SOCKET'):
        os.environ.pop(key, None)
    sys.exit(Job(Path(sys.argv[2]).resolve()).execute())
