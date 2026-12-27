import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { intlInstaller, intlSources, type IntlLink } from '@bake-native/compiler';
import { androidPermissionsWith, renderAndroidPermissionsManifest, type ResolvedPermissions } from '../permissions.ts';
import { ANDROID_ABIS } from './android-abis.ts';
import {
  appSources,
  linkHeader,
  type IntlLibraryFiles,
  type AppModuleUnit,
  type RegistrationView,
} from './types.ts';

const q = (v: unknown): string => JSON.stringify(v);

/** `minSdk`: bake.config.ts android.minSdk. The module declares it (a host app below it fails the
 *  manifest merge instead of running effects its API level cannot draw) and `min-sdk` holds it
 *  for the app's Gradle build (`minSdk` of the app template). */
export function androidFiles(
  target: string,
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
  const own = views.filter((v) => v.unit.app).map(({ name, unit }) => ({ name, files: unit.files }));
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
    intl
      ? `
    defaultConfig {
        minSdk = ${minSdk}
        ndk {
            abiFilters += providers.gradleProperty("bakenative.abis").orElse("arm64-v8a").get()
                .split(',').map { it.trim() }.filter { it.isNotEmpty() }
        }
        externalNativeBuild {
            cmake {
                // Hermes needs the shared C++ runtime.
                arguments += listOf(
                    "-DANDROID_STL=c++_shared",
                    "-DBAKENATIVE_ANDROID=" + rootProject.project(":bakenative").projectDir.invariantSeparatorsPath,
                )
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
  const gradle = `${linkHeader('//', target)}// A library module of the host app's build: include it (settings.gradle.kts) with the module
// projects it names and depend on it from the app. BakeNativeView registers what BakeNativeAppModules
// returns with the core built-ins.
plugins {
    alias(libs.plugins.android.library)
}

android {
    namespace = "com.bakenative.generated"
    compileSdk = 37${defaults}${sourceSets}
}

dependencies {
    implementation(project(":modules"))
    // BakeNativeAppViews returns com.bakenative.views types (the host library).
    implementation(project(":bakenative"))
${libraries.map((l: string) => `${l}\n`).join('')}}
`;
  const kotlin = `${linkHeader('//', target)}package com.bakenative.generated

import android.content.Context
import com.bakenative.modules.BakeNativeModule

/**
 * The registry modules the app has. BakeNativeView finds this object by name and
 * registers them with the core built-ins; build your own list with \`modules(context)\`.
 */
object BakeNativeAppModules {
    @JvmField val names: List<String> = listOf(${auto.map((m) => JSON.stringify(m.module)).join(', ')})

    @JvmStatic fun modules(context: Context): List<BakeNativeModule> = listOf(${auto.map((m) => `${m.class}(${m.context ? 'context' : ''})`).join(', ')})
}

/** The native views the app has; the host registers them directly. */
object BakeNativeAppViews {
    @JvmField val names: List<String> = listOf(${views.map((v) => JSON.stringify(v.name)).join(', ')})

    /** Each view's spec signature: an BakeNativePackage's \`provides.views\` (what OTA bundles may require). */
    @JvmField val signatures: Map<String, String> = mapOf(${views.map((v) => `${JSON.stringify(v.name)} to ${JSON.stringify(v.signature ?? '')}`).join(', ')})

    /** Fresh instances for one root: \`bakeNativeView.views.registerAll(BakeNativeAppViews.views())\` before \`load\`. */
    @JvmStatic fun views(): List<com.bakenative.views.BakeNativeNativeView<*>> {
        return listOf(${views.map((v) => `${v.unit.class}()`).join(', ')})
    }${
      customViews.length
        ? `\n\n    @JvmField val customViewNames: List<String> = listOf(${customViews.map((v) => JSON.stringify(v.module)).join(', ')})\n\n    @JvmStatic fun registerCustomViews() {\n${customViews.map((v) => `        com.bakenative.BakeNativeCustomViewRegistry.register(${JSON.stringify(v.module)}) { ctx -> ${v.class}(ctx) }`).join('\n')}\n    }`
        : ''
    }
}
`;
  const usesPermissions = androidPermissionsWith(
    mods.map((m) => m.module),
    permissions?.androidUsesPermissions,
  );
  const usesFeatures = permissions?.androidUsesFeatures ?? [];
  const files = [
    { path: 'build.gradle.kts', text: gradle },
    { path: 'src/main/kotlin/com/bakenative/generated/BakeNativeAppModules.kt', text: kotlin },
    // The app's minSdk (bake.config.ts android.minSdk or targets android.minSdk), read by the app's build.gradle.kts.
    { path: 'min-sdk', text: `${minSdk}\n` },
    ...(usesPermissions.length || usesFeatures.length
      ? [
          {
            path: 'src/main/AndroidManifest.xml',
            text: renderAndroidPermissionsManifest(usesPermissions, usesFeatures),
          },
        ]
      : []),
    // The app's own modules (native/<name>): their Kotlin sources, copied on every build.
    ...appSources(mods, 'src/main/kotlin/app'),
    ...appSources(own, 'src/main/kotlin/app-views'),
    ...appSources(customViews, 'src/main/kotlin/app-custom-views'),
  ];
  if (!intl) return files;
  if (!intlLibrary) throw new Error('the Android Intl library needs the files it is compiled with');
  files.push(
    { path: 'src/main/cpp/intl.cpp', text: intlInstaller(intl, { library: true }) },
    {
      path: 'src/main/assets/FormatJS_NOTICES.html',
      text: readFileSync(join(intl.sdk, 'THIRD_PARTY_NOTICES.html'), 'utf8'),
    },
  );
  const cmakePath = (path: string) => `[==[${path.replaceAll('\\', '/')}]==]`;
  const intlCmake = `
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
`;
  files.push({
    path: 'src/main/cpp/CMakeLists.txt',
    text: `${linkHeader('#', target)}# The Intl APIs the app uses, as a library that the host loads at run time.
cmake_minimum_required(VERSION 3.22.1)
project(bakeapp_intl CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
${intlCmake}`,
  });
  return files;
}
