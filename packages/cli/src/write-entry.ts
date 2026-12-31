import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

/** Publish complete entries atomically when multiple targets build the same app. */
export function writeEntry(
  file: string,
  content: string | Buffer,
  publish: (from: string, to: string) => void = renameSync,
): void {
  const bytes = typeof content === 'string' ? Buffer.from(content) : content;
  if (existsSync(file) && readFileSync(file).equals(bytes)) return;

  const tmp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(tmp, bytes, { flag: 'wx' });
  try {
    publish(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Losing permission to remove our temporary file must not mask the rename result.
    }
    // Windows can refuse the rename after another builder has published this entry.
    try {
      if (readFileSync(file).equals(bytes)) return;
    } catch {
      // A missing or unreadable entry cannot prove the other build succeeded.
    }
    throw error;
  }
}
