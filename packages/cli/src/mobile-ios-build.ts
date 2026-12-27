import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APPLE_RUNTIME_DIR, materializeAppleRuntime } from './apple-runtime.js';
import { buildXcodeGenGreenfieldDeps, readGreenfieldAppleDeps } from './ios-greenfield-deps.js';
import { refuseIosIntl } from './missing-intl-library.ts';
import type { MobileBuildOptions, MobileBuildTools } from './mobile-app.js';

// SwiftPM treats this binary target as immutable. After a checkout update it can
// still be present while missing symbols used by the new BakeNativeKit sources.
function needsAppleBuild(checkout: string, device: boolean) {
  const runtime = join(checkout, 'native/rust/artifacts/BakeNativeRust.xcframework');
  const slice = device ? 'ios-arm64' : 'ios-arm64-simulator';
  const stamp = statSync(join(runtime, 'Info.plist'), { throwIfNoEntry: false });
  if (!stamp || !existsSync(join(runtime, slice, 'libbake_abi.a'))) return true;
  const changed = (path: string): boolean => {
    const entry = statSync(path, { throwIfNoEntry: false });
    if (!entry) return false;
    if (!entry.isDirectory()) return entry.mtimeMs > stamp.mtimeMs;
    return readdirSync(path, { withFileTypes: true }).some((child) => {
      if (child.isSymbolicLink() || ['target', 'artifacts', '.build', 'tests', 'benches'].includes(child.name))
        return false;
      return changed(join(path, child.name));
    });
  };
  return ['native/rust', 'native/jsi', 'tools/build-rust-apple.sh'].some((path) => changed(join(checkout, path)));
}

// create-bake-app writes a single app target whose scheme and product match the project name.
export function readProject(host: string) {
  const text = readFileSync(join(host, 'project.yml'), 'utf8');
  const name = /^name:[ \t]*["']?([a-zA-Z0-9_-]+)["']?[ \t]*$/m.exec(text)?.[1];
  const runtime = /^ +BakeNative:\s*\r?\n +path:[ \t]*(.+)$/m
    .exec(text)?.[1]
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!name || !runtime)
    throw new Error('Expected a create-bake-app ios/project.yml with a project name and local BakeNative package.');
  return { name, runtime: resolve(host, runtime) };
}

function stageResources(host: string, bundle: string, artifacts?: Record<string, string>) {
  const catalog = 'BakeNativeBrand.xcassets';
  const native = join(bundle, 'native-app');
  if (!existsSync(join(native, 'settings.yml'))) throw new Error('Set app in bake.config.ts for the iOS host.');
  const brand = join(host, 'App', catalog);
  rmSync(brand, { recursive: true, force: true });
  if (existsSync(join(native, catalog))) cpSync(join(native, catalog), brand, { recursive: true });
  const dest = join(host, 'App/Bundle');
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  // Build reports can list both a folder and individual files inside it. Stage
  // each top-level resource once, keeping app.js and the host inputs out.
  const files = artifacts ? new Set(Object.keys(artifacts).map((name) => name.split(/[\\/]/)[0])) : readdirSync(bundle);
  for (const file of files) {
    if (
      !/^(?:app\.hbc|app\.css|manifest\.json|THIRD_PARTY_NOTICES\.(?:txt|json)|.+\.baked|assets|chunks|frames|fonts)$/.test(
        file,
      )
    )
      continue;
    const ext = file === 'chunks' ? '.hbc' : file === 'frames' ? '.baked' : undefined;
    cpSync(join(bundle, file), join(dest, file), {
      recursive: true,
      filter: ext ? (source) => source.endsWith(ext) || statSync(source).isDirectory() : undefined,
    });
  }
}

function isUploadExportOptions(plistPath: string, tools: MobileBuildTools): boolean {
  if (!existsSync(plistPath)) return false;
  const raw = readFileSync(plistPath);
  let text: string;
  if (raw.subarray(0, 8).toString('ascii') === 'bplist00' && tools.platform === 'darwin') {
    try {
      text = tools.exec('plutil', ['-convert', 'xml1', '-o', '-', plistPath]);
    } catch {
      return false;
    }
  } else {
    text = raw.toString('utf8');
  }
  return /<key>\s*destination\s*<\/key>\s*<string>\s*upload\s*<\/string>/i.test(text);
}

function readSettingsMeta(root: string): { infoKeys: Set<string>; hasDependencies: boolean } {
  const settingsFile = join(root, 'dist/ios/native-app/settings.yml');
  if (!existsSync(settingsFile)) return { infoKeys: new Set(), hasDependencies: false };
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, 'utf8')) as {
      targetTemplates?: {
        BakeNativeBranding?: {
          info?: { properties?: Record<string, unknown> };
          dependencies?: unknown[];
        };
      };
    };
    const tmpl = parsed?.targetTemplates?.BakeNativeBranding;
    return {
      infoKeys: new Set(Object.keys(tmpl?.info?.properties ?? {})),
      hasDependencies: Array.isArray(tmpl?.dependencies) && tmpl.dependencies.length > 0,
    };
  } catch {
    return { infoKeys: new Set(), hasDependencies: false };
  }
}

function authKeyArgs(opts: MobileBuildOptions, env: NodeJS.ProcessEnv): string[] {
  const keyPath = opts.authKeyPath ?? env.APP_STORE_CONNECT_API_KEY_PATH;
  const keyId = opts.authKeyId ?? env.APP_STORE_CONNECT_API_KEY_ID;
  const issuerId = opts.authKeyIssuerId ?? env.APP_STORE_CONNECT_API_KEY_ISSUER_ID;
  if (!keyPath && !keyId && !issuerId) return [];
  if (!keyPath || !keyId || !issuerId) {
    throw new Error(
      'App Store Connect API key signing requires all three of --auth-key-path, --auth-key-id, and --auth-key-issuer-id (or APP_STORE_CONNECT_API_KEY_PATH/ID/ISSUER_ID).',
    );
  }
  return [
    '-authenticationKeyPath',
    resolve(keyPath),
    '-authenticationKeyID',
    keyId,
    '-authenticationKeyIssuerID',
    issuerId,
  ];
}

export function buildIosApp(opts: MobileBuildOptions, tools: MobileBuildTools, work: string, dest?: string) {
  if (tools.platform !== 'darwin') throw new Error('Building iOS apps requires macOS with Xcode and XcodeGen.');
  const { root, ipa, exportOptions } = opts;
  // The project of create-bake-app links no Intl library.
  refuseIosIntl(
    `bake ${opts.run ? 'run' : 'package'} ios`,
    'a standalone iOS app',
    join(root, 'dist/ios'),
    opts.intlUses,
  );
  const host = join(root, 'ios');
  const project = readProject(host);
  const checkout = opts.bakenative ? resolve(opts.bakenative) : project.runtime;
  if (checkout === join(root, APPLE_RUNTIME_DIR)) materializeAppleRuntime(root);
  else {
    if (!existsSync(join(checkout, 'Package.swift')))
      throw new Error(`BakeNative Swift package missing at ${checkout}. Pass --bakenative <checkout>.`);
    const rust = join(checkout, 'tools/build-rust-apple.sh');
    if (existsSync(rust) && needsAppleBuild(checkout, !!(opts.device || ipa)))
      tools.exec('sh', [rust], { cwd: checkout });
  }
  stageResources(host, join(root, 'dist/ios'), opts.artifacts);
  const name = project.name;
  const derived = join(root, '.bake/ios/DerivedData');
  const spec = join(work, 'project.json');
  const settingsMeta = readSettingsMeta(root);
  const greenfield = buildXcodeGenGreenfieldDeps(root, readGreenfieldAppleDeps(root));
  const packages: Record<string, Record<string, string>> = {
    ...greenfield.packages,
    BakeNative: { path: checkout },
  };
  const extraDeps = settingsMeta.hasDependencies ? [] : greenfield.dependencies;
  // XcodeGen merges the config with the user's spec, leaving the source spec untouched.
  // Appending module dependencies on the BakeNativeBranding target template preserves any
  // target-level dependencies already declared in ios/project.yml (skipped when settings.yml
  // already carries them so XcodeGen does not duplicate entries).
  // Avoid duplicating Info.plist array keys already emitted into dist/ios/native-app/settings.yml.
  const overlayInfoProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(opts.permissions?.iosInfoPlist ?? {})) {
    if (!settingsMeta.infoKeys.has(k)) overlayInfoProps[k] = v;
  }
  writeFileSync(
    spec,
    JSON.stringify({
      include: [{ path: 'project.yml', relativePaths: false }],
      packages,
      options: opts.iosMinimumOSVersion ? { deploymentTarget: { iOS: opts.iosMinimumOSVersion } } : undefined,
      ...(extraDeps.length > 0 ? { targetTemplates: { BakeNativeBranding: { dependencies: extraDeps } } } : {}),
      targets: { [name]: { info: { properties: overlayInfoProps } } },
    }),
  );
  tools.exec('xcodegen', ['generate', '--project-root', '.', '--project', '.', '--spec', spec], { cwd: host });
  const device = opts.device || ipa;
  const config = opts.release || ipa ? 'Release' : 'Debug';
  const platform = device ? 'iOS' : 'iOS Simulator';
  const destination =
    opts.deviceId && !ipa ? `platform=${platform},id=${opts.deviceId}` : `generic/platform=${platform}`;
  const team = opts.team || tools.env.DEVELOPMENT_TEAM;
  const authArgs = device ? authKeyArgs(opts, tools.env) : [];
  const args = [
    '-quiet',
    '-project',
    `${name}.xcodeproj`,
    '-scheme',
    name,
    '-configuration',
    config,
    '-destination',
    destination,
    '-derivedDataPath',
    derived,
    ...(opts.run && device && opts.deviceId ? ['-allowProvisioningDeviceRegistration'] : []),
    ...(device
      ? ['-allowProvisioningUpdates', ...authArgs, ...(team ? [`DEVELOPMENT_TEAM=${team}`] : [])]
      : ['ARCHS=arm64']),
  ];
  if (!ipa) {
    tools.exec('xcodebuild', [...args, 'build'], { cwd: host });
    return join(derived, 'Build/Products', `${config}-${device ? 'iphoneos' : 'iphonesimulator'}`, `${name}.app`);
  }
  const archive = join(work, `${name}.xcarchive`);
  const exported = join(work, 'export');
  const plist = exportOptions ? resolve(exportOptions) : join(work, 'ExportOptions.plist');
  if (exportOptions && !existsSync(plist)) throw new Error(`Export options file missing at ${plist}.`);
  if (!exportOptions)
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>method</key><string>debugging</string>
<key>signingStyle</key><string>automatic</string></dict></plist>\n`,
    );
  tools.exec('xcodebuild', [...args, '-archivePath', archive, 'archive'], { cwd: host });
  try {
    tools.exec(
      'xcodebuild',
      [
        '-exportArchive',
        '-archivePath',
        archive,
        '-exportPath',
        exported,
        '-exportOptionsPlist',
        plist,
        '-allowProvisioningUpdates',
        ...authArgs,
      ],
      { cwd: host },
    );
  } catch (error) {
    if (dest && existsSync(archive)) {
      const savedArchive = join(dest, `${name}.xcarchive`);
      rmSync(savedArchive, { recursive: true, force: true });
      cpSync(archive, savedArchive, { recursive: true, verbatimSymlinks: true });
      const msg = error instanceof Error ? error.message : String(error);
      throw new Error(`${msg}\nArchive preserved at ${savedArchive}`, { cause: error });
    }
    throw error;
  }
  if (isUploadExportOptions(plist, tools)) {
    return archive;
  }
  const files = existsSync(exported) ? readdirSync(exported).filter((file) => file.endsWith('.ipa')) : [];
  if (files.length !== 1) throw new Error(`Expected a single exported IPA, found ${files.length}.`);
  return join(exported, files[0]);
}
