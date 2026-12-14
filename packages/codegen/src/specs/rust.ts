import {
  RUST_KEYWORDS,
  docLines,
  enumCases,
  optionalUnknown,
  q,
  snake,
  specHeader,
  upperCamel,
  type ModuleSpec,
  type ModuleSpecField,
  type ModuleSpecType,
} from './types.ts';

function rustType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return 'String';
    case 'number':
      return 'f64';
    case 'int':
      return 'i64';
    case 'boolean':
      return 'bool';
    case 'unknown':
      return 'Any';
    case 'void':
      return '()';
    case 'nullable':
      return `Option<${rustType(t.of)}>`;
    case 'array':
      return `Vec<${rustType(t.of)}>`;
    case 'map':
      return `HashMap<String, ${rustType(t.of)}>`;
    default:
      return t.name;
  }
}

export const rustId = (s: string): string => (RUST_KEYWORDS.has(s) ? `r#${s}` : s);
/** An optional `unknown` field may be left out: `OptionalAny` (its TypeScript stays `unknown`). */
export const rustFieldType = (f: ModuleSpecField): string => (optionalUnknown(f) ? 'OptionalAny' : rustType(f.type));

export function rustTrait(spec: ModuleSpec): string {
  const L: string[] = [];
  L.push(`pub trait ${spec.name}Spec: Send + Sync + 'static {\n`);
  for (const m of spec.members) {
    L.push(
      docLines('    ', '///', m.doc, [
        m.kind === 'asyncFunction'
          ? 'Called on a worker thread; the promise settles with the result.'
          : m.kind === 'function'
            ? "Called on the JS thread, inside the JS call: post UI work to the host's UI thread without waiting for it."
            : m.kind === 'event'
              ? "Called on the JS thread when JS's first listener comes: start the source, call emit from any thread; the returned subscription stops it (after the last listener goes)."
              : 'Read once, when the module is installed.',
      ]),
    );
    if (m.kind === 'event') {
      const value = m.returns.t === 'void' ? '' : rustType(m.returns);
      L.push(
        `    fn ${rustId(snake(m.name))}(&self, emit: Box<dyn Fn(${value}) + Send + Sync>) -> Result<Subscription, ModuleError>;\n`,
      );
      continue;
    }
    const params = m.params.map((p) => `, ${rustId(snake(p.name))}: ${rustType(p.type)}`).join('');
    const ret = m.kind === 'constant' ? rustType(m.returns) : `Result<${rustType(m.returns)}, ModuleError>`;
    L.push(`    fn ${rustId(snake(m.name))}(&self${params}) -> ${ret};\n`);
  }
  L.push('}\n\n');
  return L.join('');
}

/** `<snake>_spec.rs`: records, enums, the trait and `<snake>_module::<T>` (the glue). */
export function rustSpec(
  spec: ModuleSpec,
  { source = `${spec.name}.native.ts`, crate = 'bake_runtime' }: { source?: string; crate?: string } = {},
): string {
  const s = snake(spec.name);
  const L: string[] = [];
  L.push(specHeader('//', source));
  L.push(`#![allow(non_snake_case, dead_code, unused_imports, clippy::all)]\n\n`);
  L.push(`use std::collections::HashMap;\nuse std::sync::Arc;\n\nuse ${crate}::modules::*;\n`);
  for (const e of spec.enums) {
    L.push(
      `\n${crate}::modules::js_enum! {\n${docLines('    ', '///', e.doc)}    pub enum ${e.name} { ${enumCases(
        e,
        upperCamel,
        'Rust',
      )
        .map((c) => `${c.id} = ${q(c.raw)}`)
        .join(', ')} }\n}\n`,
    );
  }
  for (const r of spec.records) {
    L.push(
      `\n${crate}::modules::js_record! {\n${docLines('    ', '///', r.doc)}    pub struct ${r.name} { ${r.fields.map((f) => `pub ${f.name}: ${rustFieldType(f)}`).join(', ')} }\n}\n`,
    );
  }
  // A tagged union: an enum with a struct variant per case, its tag field in brackets.
  for (const u of spec.unions) {
    L.push(
      `\n${crate}::modules::js_union! {\n${docLines('    ', '///', u.doc, [`Tagged by \`${u.tag}\`.`])}    pub enum ${u.name} [${q(u.tag)}] {\n`,
    );
    for (const c of u.cases) {
      L.push(
        `${docLines('        ', '///', c.doc)}        ${upperCamel(c.value)} = ${q(c.value)} {${c.fields.length ? ` ${c.fields.map((f) => `${f.name}: ${rustFieldType(f)}`).join(', ')} ` : ''}},\n`,
      );
    }
    L.push(`    }\n}\n`);
  }
  L.push(
    `\n${docLines(
      '',
      '///',
      spec.doc,
      spec.throws.map(
        (t) => `Throws \`${t.split(' ')[0]}\`${t.includes(' ') ? `: ${t.slice(t.indexOf(' ') + 1)}` : ''}`,
      ),
    )}`,
  );
  L.push(
    `/// \`native.${spec.name}\`: implement it on a type (its dependencies are its fields);\n/// \`${s}_module(value)\` makes it a module.\n`,
  );
  L.push(rustTrait(spec));
  L.push(`struct ${spec.name}Glue<T: ${spec.name}Spec>(Arc<T>);\n\n`);
  L.push(
    `impl<T: ${spec.name}Spec> NativeModule for ${spec.name}Glue<T> {\n    fn name(&self) -> &str {\n        ${q(spec.name)}\n    }\n\n`,
  );
  L.push(`    fn definition(&self) -> ModuleDefinition {\n        let mut definition = ModuleDefinition::new();\n`);
  for (const m of spec.members) {
    const names = `&[${m.params.map((p) => q(p.name)).join(', ')}]`;
    const pat = `(${m.params.map((p) => `${rustId(snake(p.name))},`).join(' ')})`;
    const ptys = `(${m.params.map((p) => `${rustType(p.type)},`).join(' ')})`;
    const args = m.params.map((p) => `, ${rustId(snake(p.name))}`).join('');
    const mname = rustId(snake(m.name));
    L.push(`        let module = self.0.clone();\n`);
    if (m.kind === 'constant') {
      L.push(`        definition = definition.constant(${q(m.name)}, move || module.${mname}());\n`);
    } else if (m.kind === 'event') {
      const emitted =
        m.returns.t === 'void' ? `move || sink.emit(())` : `move |value: ${rustType(m.returns)}| sink.emit(value)`;
      L.push(
        `        definition = definition.event::<${rustType(m.returns)}>(${q(m.name)}, move |sink: EventSink| module.${mname}(Box::new(${emitted})));\n`,
      );
    } else if (m.kind === 'function') {
      L.push(
        `        definition = definition.function(${q(m.name)}, ${names}, move |${pat}: ${ptys}| module.${mname}(${args.slice(2)}));\n`,
      );
    } else {
      L.push(
        `        definition = definition.async_function(${q(m.name)}, ${names}, move |${pat}: ${ptys}, promise: Promise<${rustType(m.returns)}>| {\n`,
      );
      L.push(
        `            let module = module.clone();\n            generated::on_worker(move || match module.${mname}(${args.slice(2)}) {\n                Ok(v) => promise.resolve(v),\n                Err(e) => promise.reject(e),\n            });\n            Ok(())\n        });\n`,
      );
    }
  }
  L.push(`        definition\n    }\n}\n\n`);
  L.push(`/// \`module\` as \`native.${spec.name}\`: \`modules.register_arc(${s}_module(MyImpl::new(...)))\`.\n`);
  L.push(
    `pub fn ${s}_module<T: ${spec.name}Spec>(module: T) -> Arc<dyn NativeModule> {\n    Arc::new(${spec.name}Glue(Arc::new(module)))\n}\n`,
  );
  return L.join('');
}
