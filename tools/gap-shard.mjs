// node only.mjs <file> <count> <shard> <shards>: the ids of every <shards>-th wrong change
const [f, n, k, of] = process.argv.slice(2); const a = [];
for (let i = +k; i <= +n; i += +of) a.push(`packages/core/src/${f}.js:M${i}`);
console.log(a.join(','));
