# mutants.py <head> <probe> <logs>: each wrong change alone, seen by this comparison and by the tests of bake-text.
import sys,subprocess,re,os
head,probe,logs,which=sys.argv[1:]; which=[int(k) for k in which.split(',')]; S=head+'/native/rust/crates/bake-text/src/'
M=[
('control: the whole advance counts, not half','layout.rs','advance_share(&self.text, i) / 2.0,','advance_share(&self.text, i),'),
('margin 4 px -> 2 px','line_search.rs','const MARGIN: f64 = 4.0;','const MARGIN: f64 = 2.0;'),
('margin 4 px -> -40 px','line_search.rs','const MARGIN: f64 = 4.0;','const MARGIN: f64 = -40.0;'),
('no least of what follows','line_search.rs','least = least.min(*at);','least = *at;'),
('the skipped places do not limit the reuse','line_search.rs','self.below = self.below.min(bound);','let _ = bound;'),
('a surprise is forgotten','line_search.rs','if fits(end(far)) { self.surprised = true } else { left = far }','if !fits(end(far)) { left = far }'),
('the widest place is not asked','line_search.rs','if fits(end(far)) { self.surprised = true } else { left = far }','left = far;'),
('one halving too many is skipped','line_search.rs','        Some(count >> turn)\n','        Some(count >> (turn + 1))\n'),
('the places after the next item forget the kerning','inline.rs','map_or(usize::MAX, |it| it.start).min(kerning.peek().map_or(usize::MAX, |&&(offset, _)| offset));','map_or(usize::MAX, |it| it.start);'),
('the line feed is searched once only','line_search.rs','if self.hard_end <= start {','if self.hard_end == 0 {'),
('joined parts count in full','line_search.rs','    if joined || extends(c) {\n        return 0.0;','    if joined || extends(c) {\n        return 1.0;'),
('hanging spaces count','layout.rs',"c if c == 0x0A || hangs(c) && self.block.white_space != WhiteSpace::BreakSpaces => 0.0,",'0x0A => 0.0,'),
('a tab counts as a stop','layout.rs','map_or(0.0, |&(_, stop)| stop.letter_spacing.min(0.0))','map_or(0.0, |&(_, stop)| stop.interval)'),
('negative box edges are left out','inline.rs','below += self.boxes[b].edge(0).min(0.0)','below += self.boxes[b].edge(0).max(0.0)'),
('the kerning of seams is left out','inline.rs','below += between.min(0.0) - layout_unit(self.block.text.scale);','below += (between - between) * layout_unit(1.0);'),
('the width of an atomic inline is doubled','inline.rs','atomic = Some(atomics.get(k).map_or(0.0, |a| a.width)),','atomic = Some(atomics.get(k).map_or(0.0, |a| a.width * 2.0)),'),
('cluster_ends parts every two flags halves','letters.rs','letters_apart(prev, c, || indicators % 2 == 0)','letters_apart(prev, c, || true)'),
('Arabic and Hebrew letters count in full','line_search.rs','0x0671..=0x06D3 if !joined => return 0.5,','0x0671..=0x06D3 if !joined => return 1.0,'),
('the floor is never made','line_search.rs','if cfg!(test) { 24 } else { 128 }','if cfg!(test) { 1 << 40 } else { 1 << 40 }'),
('a surprise is never noted after a cut','line_search.rs','                self.surprised = true;\n            }\n        }\n','            }\n        }\n'),
]
env={**os.environ}
def sh(cmd,cwd,log):
    p=subprocess.run(cmd,cwd=cwd,shell=True,capture_output=True,text=True,env=env); open(log,'w').write(p.stdout+p.stderr); return p.returncode,p.stdout+p.stderr
def one(k,name):
    _,o=sh('cargo build --profile quick 2>&1 && (ulimit -v 3000000; timeout 120 ./target/quick/rv1731 quick 36; echo END $?)',probe,f'{logs}/mut-{k}-probe.log'); seen=re.findall(r'^SEEN .*',o,re.M) or ['NO RESULT '+' / '.join(re.findall(r'^error.*|panicked.*|memory allocation.*|^END .*',o,re.M))[:300]]
    c,o=sh('cargo test -p bake-text --no-run 2>&1 && (ulimit -v 3000000; timeout 240 cargo test -p bake-text --no-fail-fast 2>&1); echo END $?',head+'/native/rust',f'{logs}/mut-{k}-tests.log'); red=re.findall(r'^test (\S+) \.\.\. FAILED',o,re.M)
    print(f'MUTANT {k} {name}: {seen[0]}; tests of bake-text: {"red: "+", ".join(sorted(set(red))) if red else ("none named red, "+(re.findall(r"^END .*",o,re.M) or ["?"])[-1])}',flush=True)
for k,(name,f,old,new) in enumerate(M,1):
    if k not in which: continue
    s=open(S+f).read()
    if s.count(old)!=1: print(f'MUTANT {k} {name}: TEXT FOUND {s.count(old)} TIMES',flush=True); continue
    open(S+f,'w').write(s.replace(old,new))
    try: one(k,name)
    finally: open(S+f,'w').write(s)
