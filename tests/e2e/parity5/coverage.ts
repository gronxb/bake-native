// Pin the full catalog independently of the build so removing a fixture cannot shrink both sides.
const REFERENCE_COUNT = 67;

export function checkReferenceCoverage(configured: string[], covered: string[]) {
  if (configured.length !== REFERENCE_COUNT)
    throw new Error(`parity5 configured ${configured.length} references, expected ${REFERENCE_COUNT}`);
  const present = new Set(covered);
  const missing = configured.filter((name) => !present.has(name));
  if (missing.length)
    throw new Error(
      `parity5 references ${configured.length - missing.length}/${configured.length}, missing ${missing.join(', ')}`,
    );
}
