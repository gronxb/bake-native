# mutants.py <letters.rs> <logs>: each wrong change of the rule alone; which tests of bake-text see it.
import sys,subprocess,re
f,logs=sys.argv[1:]; s=open(f).read()
A='|| advances.get(i).is_none_or(|&a| a != 0.0) || cur == 0x200B || prev == 0x200B)'; C=f'letters_apart(prev, cur, between_flags, {A}'
M=[('the rule of feca7cae5: between two flags an advance is needed too',C,f'letters_apart(prev, cur, between_flags, || true) && ({A[3:-1]})'),
('two halves are always apart',C,C.replace('between_flags,','|| true,')),
('two halves are never apart',C,C.replace('between_flags,','|| false,')),
('the advance between two others does not count',C,'letters_apart(prev, cur, between_flags, || true)'),
('cluster_ends parts every two halves','|| indicators % 2 == 0, || true','|| true, || true')]
for k,(name,a,b) in enumerate(M,1):
    assert s.count(a)==1,(name,s.count(a)); open(f,'w').write(s.replace(a,b))
    try:
        p=subprocess.run('cargo test -p bake-text --no-fail-fast',shell=True,capture_output=True,text=True,timeout=600); o=p.stdout+p.stderr
    finally: open(f,'w').write(s)
    open(f'{logs}/mut-{k}.log','w').write(o); red=sorted(set(re.findall(r'^test (\S+) \.\.\. FAILED',o,re.M)))
    print(f'MUTANT {k} {name}: compiled bake-text {"Compiling bake-text v" in o}; red: {", ".join(red) or "NONE"}; {re.findall(r"^error.*",o,re.M)[:2]}',flush=True)
