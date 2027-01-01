STEP=x; . "$RUNNER_TEMP/probe/lib.sh"; cd $L
# Why tsrs does not end: the file alone, all others, and the file without one assert in the inner loop.
node -e "
const fs=require('fs'),c=JSON.parse(fs.readFileSync('tsconfig.json','utf8'));
fs.writeFileSync('tsconfig.acc1.json',JSON.stringify({extends:'./tsconfig.json',include:[],files:['tools/ci-gate.test.ts']}));
fs.writeFileSync('tsconfig.acc2.json',JSON.stringify({extends:'./tsconfig.json',include:c.include,exclude:[...c.exclude,'tools/ci-gate.test.ts']}))"
want x-file-alone 124 timeout -k 5 60 pnpm exec tsrs --noEmit -p tsconfig.acc1.json
want x-all-others 0 timeout -k 5 120 pnpm exec tsrs --noEmit -p tsconfig.acc2.json
tail -5 $R/x-all-others.log
node -e "
const fs=require('fs'),f='tools/ci-gate.test.ts',s=fs.readFileSync(f,'utf8');
const t=s.replace(/^ {8}assert\.equal\(decideGate\(\{ \.\.\.run\.needs, \[job\].*\n/m,'');if(t===s)throw Error('no change');fs.writeFileSync(f,t)"
git diff --stat
want x-file-without-that-assert 0 timeout -k 5 60 pnpm exec tsrs --noEmit -p tsconfig.acc1.json
git checkout -q .; git clean -fq tsconfig.acc1.json tsconfig.acc2.json
# reportOnly on the stage: do the tests notice, and is a wrong type hidden?
sed -i "s/^    id: 'typecheck',/    id: 'typecheck', reportOnly: true,/" tools/check-plan.ts; git diff --stat
want x-reportonly-tests 0 pnpm exec vitest run $(git ls-files 'tools/ci-*.test.ts' 'tools/check-*.test.ts')
grep -E 'FAIL|Tests |Test Files ' $R/x-reportonly-tests.log | head
echo 'export const strokeWidth: number = "wide";' > tests/svg-parity/stroke-width.ts
want x-reportonly-wrong 0 pnpm check --only typecheck --no-cache; table x-reportonly-wrong
git clean -fq tests/svg-parity; git checkout -q .
end
