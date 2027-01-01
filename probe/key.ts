const {stageKey,worktreeFiles,toolchainLines}=await import(process.cwd()+'/tools/check-cache.ts');
const repo=process.cwd();console.log(stageKey({id:'typecheck',steps:JSON.parse((await import('node:fs')).readFileSync(process.argv[2],'utf8')).typecheck,inputs:worktreeFiles(repo),toolchain:toolchainLines(repo,process.env),repo}));
