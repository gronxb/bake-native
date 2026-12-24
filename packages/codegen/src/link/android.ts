import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { intlInstaller, intlSources, type IntlLink } from '@bake-native/compiler';
import { renderAndroidPermissionsManifest, type ResolvedPermissions } from '../permissions.ts';
import { ANDROID_ABIS } from './android-abis.ts';
import {
  appSources,
  linkHeader,
  type IntlLibraryFiles,
  type AppModuleUnit,
  type ModuleUnit,
  type RegistrationView,
} from './types.ts';

const q = (v: unknown): string => JSON.stringify(v);

/** `minSdk`: bake.config.ts android.minSdk. The module declares it (a host app below it fails the
 *  manifest merge instead of running effects its API level cannot draw) and `min-sdk` holds it
 *  for the app's Gradle build (`minSdk` of the app template). */
export function androidFiles(
  target: string,
  units: ModuleUnit[],
  views: RegistrationView[],
  minSdk: number,
  mods: AppModuleUnit[],
  auto: AppModuleUnit[] = [],
  deps: any = null,
  where: ((abs: string) => string) | null = null,
  permissions?: ResolvedPermissions,
  customViews: AppModuleUnit[] = [],
  intl?: IntlLink,
  intlLibrary?: IntlLibraryFiles,
): { path: string; text: string }[] {
  // Native views with commands: the app's view library (libbakeapp-views.so), each view's generated
  // kolibri bridge (<Name>ViewAndroid.h over <Name>ViewJSI.h) installed on every runtime by the
  // engine hook (native/android/bakenative/src/main/cpp/BakeNativeViewsAndroid.h).
  const native = views.filter((v) => v.unit.bridge);
  const own = views.filter((v) => v.unit.app).map(({ name, unit }) => ({ name, files: unit.files }));
  const projects = [...units, ...views.filter((v) => !v.unit.app)];
  const includes = native
    .map(
      (v) => `rootProject.project(${JSON.stringify(v.unit.project)}).projectDir.resolve(${JSON.stringify(v.unit.jsi)})`,
    )
    .join(', ');
  // The app modules' and views' native dependencies (<Name>.native.json): Maven artifacts, jniLibs
  // and Kotlin source folders, in this module (views are compiled into it too).
  const nd = deps?.all.android ?? { maven: [], jniLibs: [], sources: [] };
  const libraries = nd.maven.map((m: any) => `    implementation(${q(m.coordinate)})`);
  // Paths, not Providers or files: AGP 9's source set API takes strings here (as the repository's
  // registry-modules and bakenative-text-runner do).
  const sourceDirs = [
    ...nd.sources.map((d: string) => `        getByName("main").kotlin.srcDir(${q(where!(d))})`),
    ...nd.jniLibs.map((j: any) => `        getByName("main").jniLibs.srcDir(${q(where!(j.path))})`),
  ];
  const sourceSets = sourceDirs.length ? `\n    sourceSets {\n${sourceDirs.join('\n')}\n    }` : '';
  const defaults =
    native.length || intl
      ? `
    defaultConfig {
        minSdk = ${minSdk}
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
        externalNativeBuild {
            cmake {
                // kolibri's Prefab package and Hermes need the shared C++ runtime.
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DBAKENATIVE_ANDROID=" + rootProject.project(":bakenative").projectDir.invariantSeparatorsPath,
${native.length ? `                    "-DBAKE_VIEW_INCLUDES=" + listOf(${includes}).joinToString(";") { it.invariantSeparatorsPath },\n` : ''}                )
            }
        }
    }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }`
      : `
    defaultConfig { minSdk = ${minSdk} }`;
  const gradle = `${linkHeader('//', target, units)}// A library module of the host app's build: include it (settings.gradle.kts) with the module
// projects it names and depend on it from the app. BakeNativeView registers what BakeNativeAppModules
// returns with the core built-ins. A module the bundles do not use is not in the APK.
plugins {
    alias(libs.plugins.android.library)
${native.length ? '    alias(libs.plugins.kolibri)\n' : ''}}

android {
    namespace = "com.bakenative.generated"
    compileSdk = 37${defaults}${sourceSets}
}

dependencies {
    implementation(project(":modules"))
    // BakeNativeAppViews returns com.bakenative.views types (the host library).
    implementation(project(":bakenative"))
${projects.map((u) => `    implementation(project(${JSON.stringify(u.unit.project)}))`).join('\n')}${projects.length ? '\n' : ''}${libraries.map((l: string) => `${l}\n`).join('')}}
`;
  const kotlin = `${linkHeader('//', target, units)}package com.bakenative.generated

import android.content.Context
import com.bakenative.modules.BakeNativeModule

/**
 * The first-party modules this app's bundles use. BakeNativeView finds this object by name and
 * registers them with the core built-ins; build your own list with \`modules(context)\`.
 */
object BakeNativeAppModules {
    @JvmField val names: List<String> = listOf(${[...units.map((u) => u.name), ...auto.map((m) => m.module)].map((n) => JSON.stringify(n)).join(', ')})

    @JvmStatic fun modules(context: Context): List<BakeNativeModule> = listOf(${[...units.map((u) => `${u.unit.class}(context)`), ...auto.map((m) => `${m.class}(${m.context ? 'context' : ''})`)].join(', ')})
}

/** The native views this app's bundles use (manifest.json requires.views); the host registers them directly. */
object BakeNativeAppViews {
    @JvmField val names: List<String> = listOf(${views.map((v) => JSON.stringify(v.name)).join(', ')})

    /** Each view's spec signature: an BakeNativePackage's \`provides.views\` (what OTA bundles may require). */
    @JvmField val signatures: Map<String, String> = mapOf(${views.map((v) => `${JSON.stringify(v.name)} to ${JSON.stringify(v.signature ?? '')}`).join(', ')})

    /** Fresh instances for one root: \`bakeNativeView.views.registerAll(BakeNativeAppViews.views())\` before \`load\`. */
    @JvmStatic fun views(): List<com.bakenative.views.BakeNativeNativeView<*>> {
${native.length ? '        com.bakenative.views.NativeViews.load("bakeapp-views") // their commands: src/main/cpp\n' : ''}        return listOf(${views.map((v) => `${v.unit.class}()`).join(', ')})
    }${
      customViews.length
        ? `\n\n    @JvmField val customViewNames: List<String> = listOf(${customViews.map((v) => JSON.stringify(v.module)).join(', ')})\n\n    @JvmStatic fun registerCustomViews() {\n${customViews.map((v) => `        com.bakenative.BakeNativeCustomViewRegistry.register(${JSON.stringify(v.module)}) { ctx -> ${v.class}(ctx) }`).join('\n')}\n    }`
        : ''
    }
}
`;
  const hasAndroidPerms =
    permissions && (permissions.androidUsesPermissions.length > 0 || permissions.androidUsesFeatures.length > 0);
  const files = [
    { path: 'build.gradle.kts', text: gradle },
    { path: 'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt', text: kotlin },
    // The app's minSdk (bake.config.ts android.minSdk or targets android.minSdk), read by the app's build.gradle.kts.
    { path: 'min-sdk', text: `${minSdk}\n` },
    ...(hasAndroidPerms
      ? [
          {
            path: 'src/main/AndroidManifest.xml',
            text: renderAndroidPermissionsManifest(permissions.androidUsesPermissions, permissions.androidUsesFeatures),
          },
        ]
      : []),
    // The app's own modules (native/<name>): their Kotlin sources, copied on every build.
    ...appSources(mods, 'src/main/kotlin/app'),
    ...appSources(own, 'src/main/kotlin/app-views'),
    ...appSources(customViews, 'src/main/kotlin/app-custom-views'),
  ];
  if (!native.length && !intl) return files;
  if (intl && !intlLibrary) throw new Error('the Android Intl library needs the files it is compiled with');
  if (intl)
    files.push(
      { path: 'src/main/cpp/intl.cpp', text: intlInstaller(intl, { library: true }) },
      {
        path: 'src/main/assets/FormatJS_NOTICES.html',
        text: readFileSync(join(intl.sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8'),
      },
    );
  const cmakePath = (path: string) => `[==[${path.replaceAll('\\', '/')}]==]`;
  const intlCmake =
    intl && intlLibrary
      ? `
set(SDK ${cmakePath(intl.sdk)})
${ANDROID_ABIS.map(({ abi, rust }, i) => `${i ? 'elseif' : 'if'}(ANDROID_ABI STREQUAL "${abi}")\n  set(triple ${rust})\n`).join('')}else()
  message(FATAL_ERROR "Unsupported BakeNative Intl ABI: \${ANDROID_ABI}")
endif()
if(NOT EXISTS "\${SDK}/lib/\${triple}/libformatjs_intl_hermes.a")
  message(FATAL_ERROR "This app uses Intl, and FormatJS ${intl.version} has no library for \${ANDROID_ABI}. Remove \${ANDROID_ABI} from the app's ABIs, or remove \`locales\` from bake.config.ts.")
endif()
# Its own jsi.cpp, and no symbol of the host: a released host exports none.
add_library(bakeapp-intl SHARED intl.cpp ${cmakePath(intlLibrary.source)} ${intlSources(intl)
          .map((f) => `"\${SDK}/src/${f}"`)
          .join(' ')})
target_include_directories(bakeapp-intl PRIVATE "\${SDK}/include" ${intlLibrary.include.map(cmakePath).join(' ')})
target_compile_definitions(bakeapp-intl PRIVATE JSI_EXPORT=)
target_compile_options(bakeapp-intl PRIVATE -fexceptions -ffunction-sections -fdata-sections -fvisibility=hidden)
target_link_libraries(bakeapp-intl PRIVATE "\${SDK}/lib/\${triple}/libformatjs_intl_hermes.a" dl m)
target_link_options(bakeapp-intl PRIVATE "LINKER:--no-undefined,--gc-sections,--exclude-libs,ALL,-z,max-page-size=16384")
`
      : '';
  files.push({
    path: 'src/main/cpp/CMakeLists.txt',
    text: `${linkHeader('#', target, units)}# The app's view library: the commands of the native views the bundles use (JSI host functions ->
# kolibri -> Kotlin). Links the host's prebuilt core and Hermes (build-rust.sh) and kolibri (Prefab).
cmake_minimum_required(VERSION 3.22.1)
project(bakeapp_views CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
${intlCmake}${
      native.length
        ? `find_package(kolibri-android REQUIRED CONFIG)
add_library(bakeapp-views SHARED views.cpp)
target_include_directories(bakeapp-views PRIVATE
  "\${BAKENATIVE_ANDROID}/src/main/cpp"
  "\${BAKENATIVE_ANDROID}/build/hermes-include"
  "\${BAKENATIVE_ANDROID}/../../hermes/BakeNativeJSI/include"
  "\${BAKENATIVE_ANDROID}/../../hermes/BakeNativeHermes/include"
  \${BAKE_VIEW_INCLUDES})
target_link_directories(bakeapp-views PRIVATE "\${BAKENATIVE_ANDROID}/build/rustJniLibs/\${ANDROID_ABI}")
target_link_libraries(bakeapp-views PRIVATE kolibri-android::kolibri bakenative bakehermes hermesvm)
target_link_options(bakeapp-views PRIVATE "LINKER:--no-undefined")
`
        : ''
    }`,
  });
  if (!native.length) return files;
  files.push({
    path: 'src/main/cpp/views.cpp',
    text: `${linkHeader('//', target, units)}// The app's view library: JNI_OnLoad loads kolibri, registers the runtime natives and the engine
// hook, and resolves each view's Kotlin entry points once (BakeNativeViewsAndroid.h).
#include <jni.h>
${native.map((v) => `#include "${v.unit.bridge}"`).join('\n')}

namespace {
void install(facebook::jsi::Runtime &rt, bake_engine *engine) {
${native.map((v, i) => `  ${v.unit.namespace}::install(rt, engine, ${i});`).join('\n')}
}
}  // namespace

extern "C" JNIEXPORT jint JNI_OnLoad(JavaVM *vm, void *) {
  jint version = bake::views::android::onLoad(vm, {{${native.map((v) => JSON.stringify(v.name)).join(', ')}}, install});
  JNIEnv *env = expo::kolibri::getEnv();
${native.map((v) => `  ${v.unit.namespace}::warm(env);`).join('\n')}
  return version;
}
`,
  });
  return files;
}
