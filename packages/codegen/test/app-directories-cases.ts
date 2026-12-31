// The folders each desktop app gets, once for the Swift and the Rust text of src/link/app-directories.ts.
// tools/registry-module-tests.ts compiles both and compares them with this table. All base folders here are
// invented: only paths are compared, and no folder is made or read.

/** The id the module tests are built with. */
export const TEST_APP_ID = 'com.example.registry.tests';

type Folders = Record<'documents' | 'cache' | 'temporary' | 'databases', string> & { shared: string | null };
type WindowsFolders = Folders & { keyValues: string; secrets: string | null; oldKeyValues: string | null };

interface Case<F = Folders> {
  name: string;
  appId: string | null;
  sandboxed?: boolean;
  /** Paths below `/user`, where `/user` is an invented home folder. */
  expected: F;
}

/** The bases: Documents, Support, Caches and Temp are the answers of macOS. */
export const MAC_CASES: Case[] = [
  {
    name: 'an app with an id has folders of its own',
    appId: 'com.example.one',
    expected: {
      documents: 'Support/com.example.one/Documents',
      cache: 'Caches/com.example.one',
      temporary: 'Temp/com.example.one',
      databases: 'Support/com.example.one/sqlite',
      shared: 'Support/bakenative-sqlite',
    },
  },
  {
    name: 'a program without an id gets a temporary folder',
    appId: null,
    expected: {
      documents: 'Temp/bakenative-no-id-42/Documents',
      cache: 'Temp/bakenative-no-id-42/Cache',
      temporary: 'Temp/bakenative-no-id-42/Temp',
      databases: 'Temp/bakenative-no-id-42/sqlite',
      shared: null,
    },
  },
  ...[null, 'com.example.one'].map((appId) => ({
    name: `a sandboxed app ${appId ? 'with' : 'without'} an id keeps the folders of its container`,
    appId,
    sandboxed: true,
    expected: {
      documents: 'Documents',
      cache: 'Caches',
      temporary: 'Temp',
      databases: 'Support/bakenative-sqlite',
      shared: null,
    },
  })),
];

/** The bases: Local is %LOCALAPPDATA% and Temp is %TEMP%. */
export const WINDOWS_CASES: Case<WindowsFolders>[] = [
  {
    name: 'an app with an id has folders of its own',
    appId: 'com.example.one',
    expected: {
      documents: 'Local/BakeNative/apps/com.example.one/Documents',
      cache: 'Local/BakeNative/apps/com.example.one/Cache',
      temporary: 'Temp/BakeNative/com.example.one',
      databases: 'Local/BakeNative/apps/com.example.one/sqlite',
      shared: 'Local/BakeNative/sqlite',
      keyValues: 'Local/BakeNative/apps/com.example.one/kv-storage',
      secrets: 'Local/BakeNative/apps/com.example.one/secure-storage',
      oldKeyValues: 'Local/BakeNative/kv-storage',
    },
  },
  {
    ...MAC_CASES[1]!,
    expected: {
      ...MAC_CASES[1]!.expected,
      keyValues: 'Temp/bakenative-no-id-42/kv-storage',
      secrets: null,
      oldKeyValues: null,
    },
  },
];

/** The table as an XCTest file, with what `create` may make. */
export function appDirectoriesSwiftTests(): string {
  const url = (path: string | null) => (path === null ? 'nil' : `url(${JSON.stringify(path)})`);
  return `import Foundation
import XCTest
@testable import BakeNativeAppModules

final class AppDirectoriesTests: XCTestCase {
  private func url(_ path: String) -> URL { URL(fileURLWithPath: "/user/\\(path)", isDirectory: true) }

  func testTheTable() {
    let system = AppDirectories.System(
      documents: url("Documents"), applicationSupport: url("Support"), caches: url("Caches"),
      temporary: url("Temp"), processID: 42)
${MAC_CASES.map(
  ({ name, appId, sandboxed = false, expected: e }) => `    do {
      let own = AppDirectories(appID: ${JSON.stringify(appId) === 'null' ? 'nil' : JSON.stringify(appId)}, sandboxed: ${sandboxed}, system: system)
      XCTAssertEqual(own.documents, ${url(e.documents)}, ${JSON.stringify(name)})
      XCTAssertEqual(own.cache, ${url(e.cache)}, ${JSON.stringify(name)})
      XCTAssertEqual(own.temporary, ${url(e.temporary)}, ${JSON.stringify(name)})
      XCTAssertEqual(own.databases, ${url(e.databases)}, ${JSON.stringify(name)})
      XCTAssertEqual(own.sharedDatabases, ${url(e.shared)}, ${JSON.stringify(name)})
    }`,
).join('\n')}
  }

  func testThisProgramHasTheIdOfTheBuild() {
    let own = AppDirectories.current
    for folder in [own.documents, own.cache, own.temporary, own.databases] {
      XCTAssertTrue(folder.pathComponents.contains(${JSON.stringify(TEST_APP_ID)}), folder.path)
    }
  }

  func testCreateMakesOnlyTheFolderThatThePathIsIn() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("AppDirectoriesTests-\\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: root) }
    let one = root.appendingPathComponent("one/deep", isDirectory: true)
    let two = root.appendingPathComponent("two", isDirectory: true)
    let there = { (folder: URL) in FileManager.default.fileExists(atPath: folder.path) }
    for outside in ["one", "two-more/file", "one/deeper"] {
      try AppDirectories.create([one, two], for: root.appendingPathComponent(outside))
      XCTAssertFalse(there(root), outside)
    }
    try AppDirectories.create([one, two], for: one.appendingPathComponent("file"))
    XCTAssertTrue(there(one))
    XCTAssertFalse(there(two))
    try AppDirectories.create([one, two], for: two)
    XCTAssertTrue(there(two))
    try FileManager.default.removeItem(at: one)
    try AppDirectories.create([one, two], for: one.appendingPathComponent("file"))
    XCTAssertTrue(there(one), "a folder that was removed comes back")
  }
}
`;
}

/** The table as a Rust test module, for the end of app_directories.rs. */
export function appDirectoriesRustTests(): string {
  const path = (p: string) => `at(${JSON.stringify(p)})`;
  return `
#[cfg(test)]
mod tests {
    use super::*;

    fn at(path: &str) -> PathBuf {
        std::iter::once("user").chain(path.split('/')).collect()
    }

    #[test]
    fn the_table() {
        let system = System { local_app_data: Some(at("Local")), temporary: at("Temp"), process_id: 42 };
${WINDOWS_CASES.map(
  ({ name, appId, expected: e }) => `        assert_eq!(
            AppDirectories::new(${appId === null ? 'None' : `Some(${JSON.stringify(appId)})`}, &system),
            AppDirectories {
                documents: ${path(e.documents)},
                cache: ${path(e.cache)},
                temporary: ${path(e.temporary)},
                databases: ${path(e.databases)},
                key_values: ${path(e.keyValues)},
                secrets: ${e.secrets === null ? 'None' : `Some(${path(e.secrets)})`},
                old_key_values: ${e.oldKeyValues === null ? 'None' : `Some(${path(e.oldKeyValues)})`},
                shared_databases: ${e.shared === null ? 'None' : `Some(${path(e.shared)})`},
            },
            ${JSON.stringify(name)}
        );`,
).join('\n')}
        let homeless = System { local_app_data: None, ..system };
        assert_eq!(
            AppDirectories::new(Some("com.example.one"), &homeless),
            AppDirectories::new(None, &homeless),
            "without LOCALAPPDATA nothing can be kept"
        );
    }

    #[test]
    fn the_program_has_the_id_of_the_build() {
        assert_eq!(APP_ID, Some(${JSON.stringify(TEST_APP_ID)}));
    }

    #[test]
    fn create_folders_makes_only_the_folder_that_the_path_is_in() {
        let root = std::env::temp_dir().join(format!("bakenative-app-directories-{}", std::process::id()));
        let (one, two) = (root.join("one").join("deep"), root.join("two"));
        let folders: [&Path; 2] = [&one, &two];
        for outside in [root.join("one"), root.join("two-more"), root.join("one").join("deeper")] {
            create_folders(&folders, &outside).unwrap();
            assert!(!root.exists(), "{outside:?}");
        }
        create_folders(&folders, &one.join("file")).unwrap();
        assert!(one.is_dir() && !two.exists());
        create_folders(&folders, &two).unwrap();
        assert!(two.is_dir());
        std::fs::remove_dir_all(&one).unwrap();
        create_folders(&folders, &one.join("file")).unwrap();
        assert!(one.is_dir(), "a folder that was removed comes back");
        std::fs::remove_dir_all(&root).unwrap();
    }
}
`;
}
