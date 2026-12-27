// coins.mjs <checkout> : the tickers of react/coin-list in the order of its rows. pairs.mjs finds the list's position by them.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { makeCoins } = await import(pathToFileURL(resolve(process.argv[2], 'examples/showcase/src/data.js')).href);
console.log(JSON.stringify(makeCoins(5000).map(({ ticker }) => ticker)));
