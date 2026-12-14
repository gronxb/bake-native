// Every emitted chunk is chunks/<logicalId>-<hash8>.hbc. Keep only the hashes
// in the shell and construct a path when that module is actually requested.
export function chunkManifest(chunkMap: Record<string, string>): string {
  const hashes = Object.keys(chunkMap)
    .sort()
    .map((id) => [id, chunkMap[id].slice(-12, -4)]);
  return `__bnChunk.m=${JSON.stringify(Object.fromEntries(hashes))};`;
}
