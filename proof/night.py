"""One detached night. Start only on the coordinator's go. Only preflight can repeat."""
import contextlib, datetime as dt, hashlib, json, math, os, re, shutil, signal
import subprocess as sp
import sys, time, secrets
from pathlib import Path

HOME = Path.home()
E = HOME/'bn-evidence'
H = E/'air-run-list'
D = E/'i505-build/number-options/run4'
B = H/'host/beside'
P = E/'intl-cold-1165.YLc9iIhs'
X = E/'ellipsis-rows'
KIT = X/'kit-text/benchmarks/text-mount'
HERE = Path(__file__).resolve().parent
LOCK = HOME/'.disk-keeper/lock'
GUARD = E/'timed-row'
PARTS = ('d-control','cold','d-verdict','old','planted')
def next_cutoff(now):
    cutoff=now.replace(hour=7,minute=0,second=0,microsecond=0)
    return (cutoff if now<cutoff else cutoff+dt.timedelta(days=1)).timestamp()

END=next_cutoff(dt.datetime.now(dt.timezone(dt.timedelta(hours=9))))
ROWS = ['unit','KRW','KRW name','decimal','sign always']
OUT = None
done = set()
boots = set()
stopping = False

class Halt(Exception):
    def __init__(self, why, code=2):
        self.why, self.code = why, code

def check(ok, why, code=2):
    if not ok: raise Halt(why, code)

def stamp():
    return dt.datetime.now().isoformat(timespec='seconds')

def status(part, start, code, why):
    with (OUT/'status').open('a') as file:
        print(part, start, stamp(), code, why, file=file, flush=True)
    done.add(part)

def space():
    return shutil.disk_usage(E).free//1048576

def room(minutes):
    check(space() >= max(35000, 31300 + minutes*80), 'insufficient-planned-disk', 76)
    check(time.time() + 60*(minutes+15) < END, 'night-deadline', 75)

@contextlib.contextmanager
def exclusive(path, key):
    try: f=path.open('x')
    except FileExistsError: raise Halt('busy-lock', 6)
    with f: f.write(key)
    try: yield
    finally:
        if path.is_file() and path.read_text()==key: path.unlink()

def invoke(args, seconds, env=None, log=None, monitor=False, closing=False):
    # No sidecar watcher. The parent checks space for the pieces trials.
    until = min(time.monotonic()+seconds, time.monotonic()+END-time.time()-(0 if closing else 240))
    check(until>time.monotonic(), 'night-deadline', 75)
    with (log.open('xb') if log else contextlib.nullcontext(sp.PIPE)) as dest:
        p=sp.Popen(args, stdin=sp.DEVNULL, stdout=dest, stderr=sp.STDOUT if log else sp.DEVNULL,
                   env=env, start_new_session=True, cwd=H)
        try:
            while True:
                left=until-time.monotonic()
                check(left>0, 'timeout', 75)
                if monitor: check(space()>=31000, 'disk-stop', 76)
                try:
                    data,_=p.communicate(timeout=min(5,left) if monitor else left)
                    return p.returncode, (data or b'').decode(errors='replace').strip()
                except sp.TimeoutExpired: continue
        finally:
            if p.poll() is None:
                with contextlib.suppress(ProcessLookupError): os.killpg(p.pid,signal.SIGTERM)
                try: p.wait(timeout=6)
                except sp.TimeoutExpired:
                    with contextlib.suppress(ProcessLookupError): os.killpg(p.pid,signal.SIGKILL)
                    p.wait(timeout=3)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def verify():
    pins=HERE/'inputs.sha256'
    check(digest(pins)==os.environ.get('NIGHT_PINS'),'unapproved-inputs')
    for line in pins.read_text().splitlines():
        sha,name=line.split('  ',1)
        check(digest(E/name)==sha,'kit-mismatch')
    for folder,manifest in [(D,'d.sha256'),(P,'SHA256SUMS')]:
        for line in (folder/manifest).read_text().splitlines():
            sha,name=line.split('  ',1)
            check(digest(folder/name)==sha,'artifact-mismatch')
    for part in PARTS[0:3:2]:
        for suffix in ('.txt','-marks.json','-first-start.txt','-audit.txt','-beside.json','-beside-first.txt','-beside.txt','-beside-error.txt'):
            check(not (D/'ad'/(part+suffix)).exists(),'previous-row-state')
    check(not (D/'ad/d-counts.txt').exists() and not (P/'cold-api28.json').exists(),'previous-output')
    check(B.joinpath('host-processes.txt').read_bytes()==KIT.joinpath('host-processes.txt').read_bytes(),'lists-differ')
    check(any(' # agent:' in x for x in (B/'host-processes.txt').read_text().splitlines() if not x.startswith('#')),'no-agent-pattern')
    lanes=[x.split() for x in (H/'host/lanes.txt').read_text().splitlines() if x.strip() and not x.lstrip().startswith('#')]
    check(len(lanes)==6 and all(len(x)==2 and x[1]=='agent' for x in lanes),'lane-mode')
    check(len({x[0] for x in lanes})==6,'duplicate-lane')
    rc,answer=invoke(['node',X/'night-step.mjs','check'],30)
    check(rc==0 and answer=='INPUTS OK','trial-inputs')

def control(text):
    # Examine only the released wrapper output after exit 0. Fail closed on partial tables.
    header='== (d) numbers 2 to 100, warm process, ms per number, 160 pairs, control'
    lines=text.splitlines()
    if lines.count(header)!=1 or 'CONTROL NOT GOOD' in text: return None
    i=lines.index(header)+1
    marked=any('the same verdict without the ' in x for x in lines[:i])
    if not marked and not any('no pair is marked' in x for x in lines[:i]): return None
    for name in ROWS:
        for label in ([name,'  not marked'] if marked else [name]):
            if i>=len(lines) or not lines[i].startswith(f'   {label:12} ') or not lines[i].endswith('  control good'): return None
            i+=1
    m=re.match(r'^   pairs of d-verdict: ([0-9]+),',lines[i] if i<len(lines) else '')
    if not m or lines[-1]!='d-control: ran 3520, passed 3520, expected 3520': return None
    n=int(m[1])
    return n if n>=160 and n%2==0 else None

# Use the existing local launcher for the selector and handover, with fresh D/S.
# The worker label and configuration never enter the source, status or output.
MAN=Path('/tmp/air488a-man')
OPEN={28:'1a2f8285cfe9c143fcc1694047ddb6e391f0485ffb1c865c9933ef5e889a6188',
      34:'485152b110cbb40428ac2026ff19d77a012e0f0fc575c3c2be1a570e5b11edb2'}

def farm(api,folder,session,action,lease_id=''):
    launcher=MAN/f'open{api}.sh'
    if action in ('grant','handover'):
        check(digest(launcher)==OPEN[api],'launcher-drift')
        prefix='farmcli lease '+('--platform ' if action=='grant' else 'handover ')
        cmd,=[s for s in launcher.read_text().splitlines() if s.startswith(prefix)]
    else:
        cmd={'list':'farmcli list --leases','release':'farmcli release "$id"'}[action]
    # No credential-bearing command is passed in argv. Source the operator's
    # existing function, then set the per-boot paths before any farm command.
    code="""set -eo pipefail
    source "$1"
    export D="$2" S="$3"
    id="$4"
    """+cmd
    rc,raw=invoke(['zsh','-fc',code,'night',f'/tmp/air488a-api{api}/env',folder,session,lease_id],
                  240 if action=='grant' else 30,closing=action in ('list','release'))
    if action=='list':
        check(rc==0,'farm-list',4)
        rows=json.loads(raw)
        check(isinstance(rows,list),'farm-shape',4)
        return [x for x in rows if x.get('label')==session]
    return rc

def on_worker(record):
    rc,raw=invoke(['simlock','--local','list','--leases'],15,closing=True)
    check(rc==0,'local-list',4)
    return [x for x in json.loads(raw) if x['id']==record.get('workerLeaseId',record['id'].split('.')[-1])
            and x.get('label')==record['label']]

def device(session, action, *args, closing=False):
    rc,raw=invoke(['agent-device',action,*args,'--session',session,'--json'],
                  30 if closing else 180,closing=closing)
    check(rc==0,action+'-failed',4)
    obj=json.loads(raw)
    check(obj.get('success') is True,action+'-unconfirmed',4)
    return obj.get('data') or {}

def release(api,folder,session,issued):
    # A TERM during one cleanup attempt must not prevent any of the others.
    ok=True
    for action in ('close','disconnect'):
        try: device(session,action,closing=True)
        except Exception: ok=False
    try: (folder/'pinned.json').unlink(missing_ok=True)
    except Exception: ok=False
    try:
        # Recover the unique label after an interrupted grant. Never release by serial.
        owned=farm(api,folder,session,'list')
        check(len(owned)<=1,'ambiguous-lease',4)
        if owned:
            check(issued is None or issued['id']==owned[0]['id'],'changed-lease',4)
            issued=owned[0]
    except Exception:
        ok=False
        owned=[issued] if issued else []
    if owned:
        try: check(farm(api,folder,session,'release',issued['id'])==0,'release-failed',4)
        except Exception: ok=False
    try:
        # A handover may already have released it. Require absence on both ends.
        if farm(api,folder,session,'list') or (issued and on_worker(issued)): ok=False
    except Exception: ok=False
    check(ok,'release-unclear',4)

@contextlib.contextmanager
def lease(part, api, minutes):
    session=OUT.name+'-'+part
    folder=OUT/part
    folder.mkdir()
    issued=None
    try:
        device(session,'connect','--remote-config',HOME/'.simlock/agent-device-farm.json')
        check(farm(api,folder,session,'grant')==0,'grant-failed',4)
        grant=json.loads((folder/'avd.json').read_text())
        record=grant['lease']
        check(record['label']==session and record['id'],'grant-identity',4)
        issued=record
        serial=grant['device']['address']
        check(grant['device']['physical'] is False and re.fullmatch('emulator-[0-9]+',serial),'emulator-only',4)
        check(len(on_worker(issued))==1,'wrong-worker',4)
        check(farm(api,folder,session,'handover',issued['id'])==0,'handover',4)
        device(session,'disconnect')
        device(session,'connect','--remote-config',folder/'pinned.json')
        data=device(session,'open','--platform','android','--no-test-ime')
        check(data['session']==session and data['platform']=='android' and data['serial']==serial,'ambiguous-assignment',4)
        port=json.loads((HOME/'.simlock/adb-server.json').read_text())['port']
        check(type(port)==int and 0<port<65536,'bad-socket',4)
        socket=f'tcp:127.0.0.1:{port}'
        env=dict(os.environ, ANDROID_SERIAL=serial, E2E_ANDROID_SERIAL=serial,
                 E2E_ANDROID_CLOUD_SESSIONS=session, ADB_SERVER_SOCKET=socket,
                 E2E_ADB_SERVER_SOCKET=socket, PIECES_RUN=OUT.name, GO='1',
                 RUN5_OUT=str(OUT/'sealed'), PYTHONDONTWRITEBYTECODE='1')
        def adb(*args):
            rc,value=invoke(['adb','-s',serial,*args],15,env)
            check(rc==0,'device-check',4)
            return value
        check(adb('get-state')=='device' and adb('shell','getprop','ro.build.version.sdk')==str(api)
              and adb('shell','getprop','ro.product.cpu.abi')=='arm64-v8a','device-properties',4)
        scales=adb('shell','dumpsys','window','windows')
        check('Animation settings: disabled=false window=1.0 transition=1.0 animator=1.0' in scales,'scales',4)
        boot=adb('shell','cat','/proc/sys/kernel/random/boot_id')
        check(re.fullmatch('[a-f0-9-]{36}',boot) and boot not in boots,'boot-reused',4)
        boots.add(boot)
        owned=farm(api,folder,session,'list')
        check(len(owned)==1 and owned[0]['id']==issued['id'],'lease-changed',4)
        worker=on_worker(owned[0])
        check(len(worker)==1,'worker-changed',4)
        need=time.time()+60*max(minutes+20,minutes*1.25)
        for row in [owned[0],worker[0]]:
            check(min(row['ttlDeadline'],row.get('idleDeadline',float('inf')))>need*1000,'short-lease',4)
        yield env,serial
    finally:
        release(api,folder,session,issued)

@contextlib.contextmanager
def awake():
    # Keep the machine awake, leaving the display free to sleep.
    with sp.Popen(['/usr/bin/caffeinate','-i','-s','-w',str(os.getpid())],
                  stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL) as helper:
        try:
            time.sleep(.2)
            check(helper.poll() is None,'no-sleep-assertion')
            yield
            check(helper.poll() is None,'lost-sleep-assertion')
        finally:
            if helper.poll() is None: helper.terminate()

def initial_look():
    # Always binding. A separate --early call only advises the operator.
    until=time.monotonic()+3600
    reserve=(50+48+44+12+4*15)*60
    rc=78
    while True:
        left=min(until-time.monotonic(), END-time.time()-reserve)
        check(left>0,'agents-or-CPU-at-start',rc)
        check(space()>=31000,'disk-stop',76)
        try: rc,report=invoke(['node',B/'beside.mjs','baseline',H/'host/lanes.txt'],min(15,left))
        except Halt as err:
            if err.why!='timeout': raise
            raise Halt('sampler-timeout',rc)
        with (OUT/'preflight').open('a') as log: print(stamp(),rc,report,file=log)
        if rc==0: return
        check(rc in (78,79),'sampler-failed',rc)
        time.sleep(max(0,min(10,until-time.monotonic(),END-time.time()-reserve)))

def gate(part,env,serial,minutes):
    log=OUT/(part+'.private')
    pieces=part in ('old','planted')
    cmd=['bash',X/('night-'+part+'.sh'),serial] if pieces else ['bash',H/'proof/run5.sh',part,serial]
    rc,_=invoke(cmd,min(150,minutes+30)*60,env,log,monitor=pieces)
    if pieces:
        check(rc==0 and log.read_text().splitlines()[-1:]==['GOOD'],'trial-incomplete-or-closed',rc or 6)
        return 0,'complete',None
    if rc in (2,3,76,80): raise Halt('kit-disk-or-unknown',rc)
    if rc==78:
        reason=(D/'ad'/(part+'-beside-error.txt')).read_text()
        check('NOT STARTED:' in reason,'sampler-failed',rc)
        # A failed disk check before pair 1 remains binding after uninstall.
        if 'too little is free' in reason:
            readings=re.findall(r'^load [0-9.]+, ([0-9]+) MiB free', (OUT/('sealed-'+part+'.txt')).read_text(),re.M)
            check(readings and min(map(int,readings))>=31000,'disk-stop',76)
        check(space()>=31000,'disk-stop',76)
        return rc,'not-started',None
    if rc==79:
        file=D/'ad'/(part+'-beside.json')
        check(file.is_file(),'sampler-failed',79)
        seen=json.loads(file.read_text()).get('found')
        check(seen is not None and 'NOT KNOWN' not in (D/'ad'/(part+'-beside.txt')).read_text(),'sampler-failed',79)
        # The sealed result stays with Audit. The next independent trial
        # starts on its own boot and its sampler checks the baseline anew.
        return rc,'closed-for-audit',None
    if rc!=0: return rc,'row-failed',None
    text=log.read_text()
    if part=='d-control':
        pairs=control(text)
        return 0,('complete' if pairs else 'control-not-good'),pairs
    return 0,'complete',None

def cold(env,serial):
    start=stamp()
    check(space()>=31000,'cold-disk-stop',76)
    if space()<32500:
        status('cold',start,76,'skip-space')
        return
    try:
        rc,_=invoke(['python3','-I',P/'run.py',serial],120,env,OUT/'cold.private')
    except Halt as e:
        if e.why!='timeout': raise
        rc=75
    status('cold',start,rc,'complete' if not rc else 'incomplete')
    check(space()>=31000,'cold-disk-stop',76)

def phase(part,api,minutes):
    start=stamp()
    try:
        room(minutes)
        with lease(part,api,minutes) as (env,serial):
            check(space()>=31000,'after-boot-space',76)
            rc,reason,pairs=gate(part,env,serial,minutes)
            if part=='d-control':
                status(part,start,rc,reason)
                if rc==0: cold(env,serial)
                else: status('cold',stamp(),None,'no-complete-control')
        if part not in done: status(part,start,rc,reason)
        check(space()>=31000,'disk-stop',76)
        return pairs
    except Exception as error:
        stop=error if isinstance(error,Halt) else Halt('unexpected-'+type(error).__name__)
        status(part+'-cleanup' if part in done else part,start,stop.code,stop.why)
        raise stop

def sequence(numbers_only=False):
    verify()
    initial_look()
    pairs=phase('d-control',28,50)
    # Maximum 150 minutes per lease including 30 minutes of operating margin.
    if pairs and math.ceil(pairs*48/160)<=120:
        phase('d-verdict',28,math.ceil(pairs*48/160))
    else:
        status('d-verdict',stamp(),None,'needs-audit' if pairs else 'control-did-not-qualify')
    if numbers_only: return
    phase('old',34,44)
    phase('planted',34,12)

def interrupt(*_):
    global stopping
    if not stopping:
        stopping=True
        raise Halt('interrupted',143)

def main():
    global OUT
    os.umask(0o077)
    if sys.argv[1:]==['--early']:
        rc,report=invoke(['node',B/'beside.mjs','early',H/'host/lanes.txt'],15)
        print(report)
        return rc
    check(sys.argv[1:] in (['--go'],['--go','--numbers-only']) and os.getenv('GO')=='1','no-go')
    check(digest(Path(__file__))==os.environ.get('NIGHT_SHA'),'not-reviewed-script')
    for key in ['BESIDE','LANES','OUT','START','LEAST','PAIRS','NO_KILL','AFTER','SIMLOCK_URL',
                'ANDROID_SERIAL','ADB_SERVER_SOCKET','ANDROID_ADB_SERVER_PORT','ANDROID_ADB_SERVER_ADDRESS']:
        os.environ.pop(key,None)
    os.environ['PATH']=str(HOME/'.local/share/mise/installs/node/24.22.1/bin')+':'+os.environ['PATH']
    tag='intl-'+time.strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(6)
    OUT=HERE/tag
    OUT.mkdir()
    signal.signal(signal.SIGHUP,signal.SIG_IGN)
    for sig in (signal.SIGINT,signal.SIGTERM): signal.signal(sig,interrupt)
    result=1
    try:
        with exclusive(LOCK,tag),exclusive(GUARD,tag+' '+str(os.getpid())+' '+stamp()),awake():
            sequence('--numbers-only' in sys.argv)
        result=0
        return result
    except Exception as e:
        err=e if isinstance(e,Halt) else Halt('unexpected-'+type(e).__name__)
        result=err.code
        status('stop',stamp(),err.code,err.why)
        return err.code
    finally:
        for part in PARTS:
            if part not in done: status(part,stamp(),None,'not-run')
        status('end',stamp(),result,'finished' if result==0 else 'stopped')

if __name__=='__main__':
    try: sys.exit(main())
    except Exception: sys.exit('preflight unavailable')
