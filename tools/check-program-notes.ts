/**
 * The lines of a stage's log in which a test program says that it ran or was skipped. A program with its own `main`
 * (`harness = false`) has no other way: cargo counts one that ends well as passed.
 */
export function programNotes(log: string): string[] {
  return log.match(/^(?:RAN|SKIPPED) \w+\b.*$/gm) ?? [];
}
