import type { IntlLink } from './plan.ts';

// The uncompiled Hermes adapters own separate Rust registries. RelativeTimeFormat's
// pack already contains number and plural data. DurationFormat takes two native packs
// without installing a replacement for the OS NumberFormat.
const loaders = new Map<string, [kind: string, method: string][]>([
  ['PluralRules', [['PluralRules', '__addLocaleData']]],
  ['ListFormat', [['ListFormat', '__addLocaleData']]],
  ['DisplayNames', [['DisplayNames', '__addLocaleData']]],
  ['RelativeTimeFormat', [['RelativeTimeFormat', '__addLocaleData']]],
  [
    'DurationFormat',
    [
      ['NumberFormat', '__addNumberFormatData'],
      ['ListFormat', '__addListFormatData'],
    ],
  ],
  ['supportedValuesOf', []],
  ['Locale', []],
  ['Segmenter', []],
]);

export function packKinds(apis: string[]): string[] {
  return [
    ...new Set(
      apis.flatMap((api) => {
        const entries = loaders.get(api);
        if (!entries) throw new Error(`Unknown FormatJS extension ${api}`);
        return entries.map(([kind]) => kind);
      }),
    ),
  ];
}

// Store each UTF-8 record once in the native image, even for aliases and shared
// dependencies. Resolve the pack for each host tag here, before writing any C++.
function packTables(link: IntlLink, kinds: string[], msvc: boolean) {
  const records = new Map<string, string>();
  const tables = kinds.map((kind) => {
    const byTag = new Map<string, string>();
    for (const pack of link.packs) {
      if (pack.kind !== kind) continue;
      for (const tag of pack.tags) {
        if (byTag.has(tag) && byTag.get(tag) !== pack.json)
          throw new Error(`Conflicting FormatJS ${kind} data for ${tag}`);
        byTag.set(tag, pack.json);
      }
    }
    const names = link.locales.map((tag) => {
      const json = byTag.get(tag);
      if (!json) throw new Error(`Missing FormatJS ${kind} data for ${tag}`);
      if (!records.has(json)) records.set(json, `pack${records.size}`);
      return records.get(json);
    });
    return `${msvc ? 'const' : 'constexpr'} std::string_view ${kind}Data[] = {${names.join(', ')}};`;
  });
  const data = [...records].map(([json, name]) => {
    // MSVC limits the size of both single and concatenated literals. Emit large
    // tables as raw UTF-8 bytes so even DisplayNames stays in read-only storage.
    const bytes = Buffer.from(json);
    if (!msvc || bytes.length < 8192) return `constexpr char ${name}[] = ${JSON.stringify(json)};`;
    const lines = [];
    for (let i = 0; i < bytes.length; i += 128) lines.push(bytes.subarray(i, i + 128).join(','));
    return `constexpr unsigned char ${name}Bytes[] = {\n${lines.join(',\n')}\n};
const std::string_view ${name}(reinterpret_cast<const char *>(${name}Bytes), sizeof(${name}Bytes));`;
  });
  return [...data, ...tables].join('\n');
}

/** The host can embed several bundles. Populate only the current bundle's registries,
 * in the order it requested its locales, before any formatter instances are created.
 * `library`: for a library of its own that the host loads at run time, not for a host that links the
 * installer. It has its own JSI, so its errors go through Hermes and it says which JSI it has. */
export function intlInstaller(link: IntlLink, { msvc = false, library = false } = {}): string {
  const kinds = packKinds(link.apis);
  const headers = link.apis.map(
    (api) =>
      `#include <formatjs/hermes/${api === 'supportedValuesOf' ? 'supported_values' : 'intl_' + api.toLowerCase()}.h>`,
  );
  const calls = link.apis.map((api) => {
    const factory = api === 'supportedValuesOf' ? 'SupportedValuesOf' : api;
    const loads = loaders
      .get(api)!
      .map(([kind, method]) => `      load("${method}", ${kind}Data);\n`)
      .join('');
    return `    if (api == "${api}") {
      formatjs::install${factory}(rt);
${loads}      continue;
    }`;
  });
  const load = kinds.length
    ? `
    auto load = [&](const char *method, const std::string_view *data) {
      auto ctor = rt.global().getPropertyAsObject(rt, "Intl").getPropertyAsObject(rt, api.c_str());
      auto add = ctor.getPropertyAsFunction(rt, method);
      std::unordered_set<const char *> seen;
      for (size_t index : selected) {
        auto json = data[index];
        if (!seen.insert(json.data()).second) continue;
        add.callWithThis(rt, ctor, jsi::String::createFromUtf8(
            rt, reinterpret_cast<const uint8_t *>(json.data()), json.size()));
      }
    };`
    : '';
  const args = 'jsi::Runtime &rt, const std::string &version, jsi::Array &locales, jsi::Array &apis';
  const exported = `extern "C"
#ifdef _MSC_VER
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
`;
  return `${library ? '#include <bake_intl_library.h>\n' : ''}${headers.join('\n')}
#include <algorithm>
#include <iterator>
#include <string_view>
#include <unordered_set>
#include <vector>
namespace jsi = facebook::jsi;
namespace {
constexpr std::string_view supported[] = {${link.locales.map((tag) => JSON.stringify(tag)).join(', ')}};
${packTables(link, kinds, msvc)}
}
${library ? 'static void installIntl' : `${exported}void bake_app_install_intl`}(
    ${args}) {
  if (version != ${JSON.stringify(link.version)}) throw jsi::JSError(rt, "Rebuild the host for this FormatJS version");
  std::vector<size_t> selected;
  for (size_t i = 0; i < locales.size(rt); ++i) {
    auto tag = locales.getValueAtIndex(rt, i).asString(rt).utf8(rt);
    auto it = std::find(std::begin(supported), std::end(supported), tag);
    if (it == std::end(supported)) throw jsi::JSError(rt, "Rebuild the host for Intl locale " + tag);
    selected.push_back(it - supported);
  }
  for (size_t i = 0; i < apis.size(rt); ++i) {
    auto api = apis.getValueAtIndex(rt, i).asString(rt).utf8(rt);${load}
${calls.join('\n')}
    // An API that this binary does not hold stays undefined: the getter that asked for it removes it (bake_intl.h).
  }
}
${
  library
    ? `
${exported}const char bake_app_intl_jsi[] = BAKE_JSI_VERSION;
${exported}void bake_app_install_intl(
    ${args}) {
  bake::own_jsi::guarded(rt, [&](jsi::Runtime &guard) { installIntl(guard, version, locales, apis); });
}
`
    : ''
}`;
}
