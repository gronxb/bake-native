"""All commands, deadlines, device records and result rows are synthetic."""
import contextlib, json, os, sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
import night as n

class Readiness(unittest.TestCase):
    def test_preflight_has_one_window_and_records_its_result(self):
        for code in (0,78,79):
            with tempfile.TemporaryDirectory() as folder:
                log=Path(folder)/'preflight'
                with patch.multiple(n,OUT=Path(folder),END=10**11,space=lambda:48000), \
                     patch.object(n,'invoke',return_value=(code,'intervals=3')) as invoke:
                    if code:
                        with self.assertRaises(n.Halt) as raised:n.initial_look()
                        self.assertEqual(raised.exception.code,code)
                    else:n.initial_look()
                invoke.assert_called_once()
                self.assertEqual(invoke.call_args.args[1],660)
                self.assertIs(invoke.call_args.kwargs['monitor'],True)
                self.assertEqual(log.read_text().split()[1:],[str(code),'intervals=3'])
    def test_early_checks_and_watches_disk(self):
        with patch.object(n.sys,'argv',['night.py','--early']), patch.object(n,'invoke',return_value=(0,'')) as invoke, patch.object(n.os,'umask'):
            with patch.object(n,'space',return_value=30999):
                with self.assertRaises(n.Halt) as caught:n.main()
                self.assertEqual(caught.exception.code,76)
                invoke.assert_not_called()
            with patch.object(n,'space',return_value=31000):
                self.assertEqual(n.main(),0)
                invoke.assert_called_once()
                self.assertIs(invoke.call_args.kwargs['monitor'],True)
    def test_cutoff_still_reserves_the_other_parts(self):
        with patch.multiple(n,END=100,space=lambda:48000),patch.object(n,'invoke') as invoke:
            with self.assertRaises(n.Halt) as raised:n.initial_look()
            self.assertEqual(raised.exception.code,75)
            invoke.assert_not_called()

class Test(unittest.TestCase):
    def setUp(self):
        self.s=tempfile.TemporaryDirectory()
        self.addCleanup(self.s.cleanup)
        self.tmp=Path(self.s.name)
        self.out=self.tmp/'job'
        self.out.mkdir()
        (self.tmp/'.simlock').mkdir()
        (self.tmp/'.simlock/adb-server.json').write_text('{"port":5000}')
        (self.tmp/'ad').mkdir()
        self.calls=[]
        self.owned=[]
        self.released=True
        self.nextboot=0
        self.now=0
        p=patch.multiple(n,HOME=self.tmp,OUT=self.out,D=self.tmp,H=self.tmp,
                         LOCK=self.tmp/'lock',GUARD=self.tmp/'guard',HERE=self.tmp,
                         boots=set(),done=set(),space=lambda:48000,invoke=self.invoke,
                         initial_look=lambda:None,verify=lambda:None,device=self.device,
                         farm=self.farm,on_worker=lambda current:self.owned,
                         END=10**11)
        p.start()
        self.addCleanup(p.stop)
        self.mode='good'
        self.did=[]
    def device(self,session,action,*args,**kwargs):
        self.calls.append(action)
        if self.mode==action: raise n.Halt('forced error',4)
        if action=='open':
            return dict(platform='android',serial='emulator-1234',session=session)
        return {}
    def farm(self,api,folder,session,action,lease_id=''):
        self.calls.append(action)
        self.api=api
        if action=='list':return self.owned
        if action=='grant':
            self.assertEqual(self.owned,[])
            self.nextboot+=1
            self.owned=[dict(id=str(self.nextboot),label=session,ttlDeadline=10**14 if self.mode!='short' else 1)]
            (folder/'avd.json').write_text(json.dumps(dict(lease=self.owned[0],device=dict(physical=False,address='emulator-1234'))))
        if action=='release':
            self.assertEqual(self.owned[0]['id'],lease_id)
            if self.mode!='stuck':self.owned=[]
        return 1 if self.mode==action else 0
    def invoke(self,args,seconds,env=None,log=None,**kw):
        if args[0]=='adb':
            return 0,{'get-state':'device','ro.build.version.sdk':str(self.api),
                      'ro.product.cpu.abi':'arm64-v8a','windows':'Animation settings: disabled=false window=1.0 transition=1.0 animator=1.0',
                      '/proc/sys/kernel/random/boot_id':str(self.nextboot).zfill(36)}[args[-1]]
        part=log.stem
        self.did.append(part)
        if part in ('old','planted'):
            log.write_text('GOOD\n' if self.mode!='bad-old' else 'INCOMPLETE\n')
            return 0,''
        if part=='cold':return (1 if self.mode=='probe-failure' else 0),''
        if self.mode in ('closed','disturbed'):
            (self.tmp/'ad/d-control-beside.json').write_text('{"found":[{"agent":true,"process":"agent"}]}')
            if self.mode=='disturbed':
                (self.tmp/'ad/d-control-beside.json').write_text('{"found":[{"load":true}]}')
            (self.tmp/'ad/d-control-beside.txt').write_text('SOMETHING RAN BESIDE IT')
            return 79,''
        if self.mode=='busy':
            (self.tmp/'ad/d-control-beside-error.txt').write_text('NOT STARTED: an agent still runs')
            return 78,''
        if self.mode=='low-at-start':
            (self.tmp/'ad/d-control-beside-error.txt').write_text('NOT STARTED: load above 8, or too little is free')
            (self.out/'sealed-d-control.txt').write_text('load 2.10, 30990 MiB free: NOT STARTED')
            return 78,''
        if self.mode=='start-unknown':
            (self.tmp/'ad/d-control-beside-error.txt').write_text('NOT STARTED: not on the list of programs: synthetic')
            return 78,''
        if self.mode=='load':return 76,''
        log.write_text(sample(bad=self.mode=='bad'))
        return 0,''
    def test_order(self):
        n.sequence()
        self.assertEqual(self.did,list(n.PARTS))
        self.assertEqual(self.nextboot,4)
        self.assertEqual(self.calls.count('release'),4)
        self.assertEqual(self.calls.count('close'),4)
        self.assertEqual(self.calls.count('disconnect'),8)
        self.assertEqual(self.owned,[])
    def test_daylight_numbers_only(self):
        n.sequence(numbers_only=True)
        self.assertEqual(self.did,['d-control','cold','d-verdict'])
        self.assertEqual(self.calls.count('release'),2)
        self.assertEqual(self.owned,[])
    def test_weak_control(self):
        self.mode='bad'
        n.sequence()
        self.assertEqual(self.did,['d-control','cold','old','planted'])
    def test_probe_is_separate(self):
        self.mode='probe-failure'
        n.sequence()
        self.assertEqual(self.did,list(n.PARTS))
    def test_agent_timeout(self):
        self.mode='busy'
        n.sequence()
        self.assertEqual(self.did,['d-control','old','planted'])
    def test_hold(self):
        self.mode='closed'
        n.sequence()
        self.assertEqual(self.did,['d-control','old','planted'])
    def test_unknown_before_pair_ends_only_control(self):
        self.mode='start-unknown'
        n.sequence()
        self.assertEqual(self.did,['d-control','old','planted'])
        self.assertIn('78 not-started',(self.out/'status').read_text())
        self.assertEqual(self.calls.count('release'),3)
    def test_load_during_pair_preserves_closure_and_next_trial(self):
        self.mode='disturbed'
        n.sequence()
        self.assertEqual(self.did,['d-control','old','planted'])
        self.assertIn('79 closed-for-audit',(self.out/'status').read_text())
        self.assertEqual(self.calls.count('release'),3)
    def test_disk_stop_survives_uninstall(self):
        self.mode='low-at-start'
        with self.assertRaises(n.Halt) as raised:n.sequence()
        self.assertEqual(raised.exception.code,76)
        self.assertEqual(self.did,['d-control'])
        self.assertEqual(self.owned,[])
    def test_machine(self):
        self.mode='load'
        with self.assertRaises(n.Halt): n.sequence()
        self.assertEqual(self.did,['d-control'])
        self.assertEqual(self.owned,[])
    def test_no_planted_if_old_incomplete(self):
        self.mode='bad-old'
        with self.assertRaises(n.Halt):n.sequence()
        self.assertEqual(self.did,list(n.PARTS[:-1]))
    def test_lease_failures(self):
        for mode in ('grant','handover','open','disconnect','close','release','short','stuck'):
            self.mode=mode
            self.calls.clear()
            with self.assertRaises(n.Halt,msg=mode):
                with n.lease(mode,28,50): pass
            for action in ('close','disconnect','release'):self.assertIn(action,self.calls)
            if mode!='stuck':self.assertEqual(self.owned,[])
    def test_failed_connect(self):
        self.mode='connect'
        with self.assertRaises(n.Halt):
            with n.lease('fail',28,50): pass
        self.assertEqual(self.calls[:3],['connect','close','disconnect'])
        self.assertNotIn('release',self.calls)
    def test_space_before_lease(self):
        for total in [35299,35300]:
            with patch.object(n,'space',lambda:total):
                if total==35299:
                    with self.assertRaises(n.Halt):n.sequence()
                    self.assertEqual(self.calls,[])
                else:n.room(50)
    def test_locks(self):
        with n.exclusive(n.LOCK,'mine'):
            with self.assertRaises(n.Halt):
                with n.exclusive(n.LOCK,'other'):pass
            n.LOCK.write_text('different')
        self.assertEqual(n.LOCK.read_text(),'different')
    def test_table(self):
        self.assertEqual(n.control(sample()),160)
        self.assertEqual(n.control(sample(marked=True)),160)
        self.assertEqual(n.control(sample(marked=True,pairs=192)),192)
        for bad in [sample(bad=True),sample(marked=True,bad=True),sample(pairs=159),
                    sample(pairs=161),sample().replace('unit','missing'),sample()[:-8],
                    sample(marked=True).replace('not marked','other',1)]:
            self.assertIsNone(n.control(bad))

def sample(marked=False,bad=False,pairs=160):
    lines=['the same verdict without the 1 marked of 160 pairs' if marked else 'no pair is marked',
           '== (d) numbers 2 to 100, warm process, ms per number, 160 pairs, control']
    for name in n.ROWS:
        lines.append(f'   {name:12} synthetic  control good')
        if marked: lines.append('     not marked synthetic  control good')
    if bad:lines[-1]=lines[-1].replace('control good','CONTROL NOT GOOD')
    lines += [f'   pairs of d-verdict: {pairs}, unit 0','d-control: ran 3520, passed 3520, expected 3520']
    return '\n'.join(lines)

if __name__=='__main__':unittest.main()
