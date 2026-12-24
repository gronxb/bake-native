// The parts of run.mjs that can be tested without timing anything.
import { execFileSync } from "node:child_process";

const LIMIT = 3; // %, for the change, and points, for the width of the control

/** The commit itself. A branch or a short name could mean another one tomorrow. */
export function commitOf(repo, name) {
  if (!/^[0-9a-f]{40}$/.test(name)) throw new Error(`"${name}" is not a full commit`);
  execFileSync("git", ["-C", repo, "cat-file", "-e", `${name}:packages/core/src/style-order.js`]);
  return name;
}

/** The whole 95 % range decides. A control that is too wide, or outside the limit itself, answers nothing: that is not a pass. */
export function verdictOf([low, high], [controlLow, controlHigh]) {
  if (controlHigh - controlLow > LIMIT || Math.max(-controlLow, controlHigh) > LIMIT) return "CANNOT ANSWER (control)";
  if (high <= LIMIT) return "ok";
  return low > LIMIT ? "ABOVE 3 %" : "CANNOT ANSWER (range crosses 3 %)";
}
