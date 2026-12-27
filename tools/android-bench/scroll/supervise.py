"""One authorized, unattended API 34 job. This is a watchdog, never a process sampler."""
from contextlib import ExitStack, contextmanager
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
COMMAND_END = END - CLEANUP_SECONDS


@contextmanager
def budget(until):
    global COMMAND_END
    previous = COMMAND_END
    COMMAND_END = min(END, until)
    try:
        yield
    finally:
        COMMAND_END = previous


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def free():
    space = os.statvfs('/System/Volumes/Data')
    return space.f_bavail * space.f_frsize >> 20


def run(*args, timeout=12, env=None):
    left = COMMAND_END - time.monotonic()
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
        self.group_stopped = True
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

    def mark_cancelled(self):
        self.cancelled = True
        if self.owns_folder:
            try:
                self.cancel.touch(exist_ok=True)
            except OSError:
                pass  # Cancellation and group termination must not depend on a writable disk.

    def interrupt(self, *_):
        self.mark_cancelled()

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

    @staticmethod
    def group_exists(pid):
        try:
            os.killpg(pid, 0)
            return True
        except ProcessLookupError:
            return False

    def stop_driver(self, proc):
        # The handshake only permits a launch once the group record exists. The whole group,
        # including any synchronous sampler or adb, must be gone before we touch the session.
        if proc.poll() is None or self.group_exists(proc.pid):
            try:
                self.mark_cancelled()
            finally:
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    proc.wait(timeout=8)
                except sp.TimeoutExpired:
                    pass
                if self.group_exists(proc.pid):
                    try:
                        os.killpg(proc.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                proc.wait(timeout=3)
        until = time.monotonic() + 3
        while self.group_exists(proc.pid) and time.monotonic() < until:
            time.sleep(0.1)
        self.group_stopped = not self.group_exists(proc.pid)
        require(self.group_stopped, 'driver group remains')

    def measure(self):
        self.check()
        with (self.folder / 'driver.log').open('x') as log:
            # Only this supervisor holds the write end. EOF wakes the separate watchdog
            # even if the driver is blocked in a synchronous command.
            proc = sp.Popen(['node', KIT / 'watchdog.mjs', self.folder], stdout=log, stderr=sp.STDOUT,
                            env=dict(os.environ, BENCH_SUPERVISOR_PID=str(os.getpid())),
                            stdin=sp.PIPE, start_new_session=True)
            self.group_stopped = False
            try:
                require(os.getpgid(proc.pid) == proc.pid, 'driver group mismatch')
                with (self.folder / 'driver-group.json').open('x') as stream:
                    json.dump(dict(supervisor=os.getpid(), group=proc.pid, session=self.session), stream)
                    stream.flush()
                    os.fsync(stream.fileno())
                self.check()
                proc.stdin.write(b'G')
                proc.stdin.flush()
                while proc.poll() is None:
                    self.check()
                    time.sleep(1)
                self.check()
                return proc.returncode
            finally:
                try:
                    self.stop_driver(proc)
                finally:
                    proc.stdin.close()

    def present(self):
        packages = set(run('adb', 'shell', 'pm', 'list', 'packages').splitlines())
        return {name for name in APPS if 'package:com.bakenative.examples.brownfield.' + name in packages}

    def clean_app(self, side):
        # A verified receipt is created only after a successful install and digest check.
        self.verify_worker()
        name = 'com.bakenative.examples.brownfield.' + side
        receipt = self.folder / 'observations' / (side + '-installed.json')
        if side not in self.present():
            require(not receipt.exists(), 'installed package disappeared')
            return
        path = run('adb', 'shell', 'pm', 'path', name, timeout=3).removeprefix('package:')
        require(re.fullmatch(r'/data/app/[A-Za-z0-9~+_=/.-]+/base.apk', path), 'ambiguous APK')
        digest = self.seal['hashes'][side]
        require(json.loads(receipt.read_text()) == dict(id=name, side=side, path=path, digest=digest,
                                                         session=self.session, lease=self.id), 'unowned package')
        require(run('adb', 'shell', 'sha256sum', path, timeout=4).split()[0] == digest, 'changed APK')
        require('Success' in run('adb', 'uninstall', name, timeout=8), 'uninstall')
        require(side not in self.present(), 'package remains')

    def release(self):
        released = self.request('release', '--run', self.session, timeout=21)
        require(all(x == self.id for x in released['leaseIds']), 'wrong release')

    def verify_release(self):
        require(not any(x.get('id') == self.id or x.get('runId') == self.session for x in local('leases')), 'lease remains')

    def cleanup(self):
        if not self.group_stopped:
            self.failures.append('driver group not confirmed stopped; manual recovery required')
            return
        # Deadlines are absolute. One invalid package cannot consume the next side's
        # allowance, or the time set aside for each independent release operation.
        if self.device_ready:
            for side in APPS:
                with budget(min(time.monotonic() + 17, END - 150)):
                    self.finish('package ' + side, lambda: self.clean_app(side))
            with budget(END - 130):
                self.finish('power and display', self.environment)
        if self.connected:
            with budget(END - 85):
                self.finish('close', lambda: self.agent('close', timeout=40))
            with budget(END - 60):
                self.finish('disconnect', lambda: self.agent('disconnect', timeout=20))
        self.finish('temporary config', self.resources.close)
        if self.lease_requested:
            with budget(END - 32):
                self.finish('release', self.release)
            with budget(END - 16):
                self.finish('verify release', self.verify_release)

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
        for name in ('watchdog.mjs', 'run.mjs', 'sample.mjs', 'compare.mjs'):
            require(digest_file(KIT / name) == self.seal['hashes'][name], 'driver input changed')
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
            self.mark_cancelled()
            print('Job stopped:', type(error).__name__)
            code = 79
        finally:
            try:
                self.cleanup()
            finally:
                if LOCK.exists() and LOCK.read_text() == self.session:
                    LOCK.unlink()
        if time.monotonic() >= END:
            self.failures.append('cleanup deadline')
        if code == 78 and not self.failures and not self.cancelled and not self.cancel.exists():
            self.clear_recovery()
            print('Not started. Release verified.')
            return 78
        if self.failures or self.cancelled or self.cancel.exists() or code not in (0, 1, 2):
            self.mark_cancelled()
            print('No table. Verify handoff:', ', '.join(self.failures) or 'interrupted or incomplete')
            return 79
        evidence = self.folder / 'observations'
        require((evidence / 'hashes.json').exists(), 'missing hash record')
        pending = (evidence / 'result.pending').exists()
        require(pending or (code == 2 and (evidence / 'stop.json').exists()), 'missing result')
        with (self.folder / 'released.json').open('x') as ready:
            json.dump(dict(code=code, freeMiB=free(), seal=os.environ['APPROVED_SEAL'],
                           hashes=digest_file(evidence / 'hashes.json')), ready)

        if pending:
            with budget(END):
                run('node', helper, 'verify', LEDGER, self.folder, seal_id, self.session)
        self.clear_recovery()
        if pending:
            os.replace(evidence / 'result.verified', evidence / 'result.json')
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
