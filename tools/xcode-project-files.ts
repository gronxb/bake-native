// Rule `xcode-project-modules` of tools/check-repo-rules.ts: the committed Xcode project of the Brownfield app
// names each Swift file that examples/brownfield-modules.ts copies from the registry modules into build/registry.
// It compares names only, so it needs neither a Mac nor XcodeGen. The generated files (`*Spec.swift` and
// `Registry.swift`) are not looked for: a new module also brings a Swift file of its own.
export const XCODE_PROJECT = 'examples/ios-brownfield/iOSBrownfield.xcodeproj/project.pbxproj';
export const XCODE_PROJECT_RULE = 'xcode-project-modules';
export const XCODE_PROJECT_FIX =
  'Write the project anew: `node examples/brownfield-modules.ts ios`, then `xcodegen generate` in ' +
  'examples/ios-brownfield, and commit project.pbxproj. A build that does not run XcodeGen fails without the file.';

/** The iOS sources of the registry modules, by the rule of `targetFiles` in packages/codegen/src/link/units.ts. */
const IOS_SOURCE = /^tests\/registry-modules\/native\/(?!.*(?:\.mac|Tests?)\.swift$)(?!.*\/tests\/).*\.swift$/;

/** The sources among `files` that no target of `project` compiles. */
export function findUnlistedSwift(files: readonly string[], project: string) {
  return files
    .filter((file) => IOS_SOURCE.test(file))
    .map((file) => file.slice(file.lastIndexOf('/') + 1))
    .filter((name) => !project.includes(`/* ${name} in Sources */`))
    .map((name) => ({
      file: XCODE_PROJECT,
      rule: XCODE_PROJECT_RULE,
      line: 1,
      column: 1,
      match: `${name} is missing`,
    }));
}
