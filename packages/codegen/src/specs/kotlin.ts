import { paramType, quoteTs, tsType } from './schema.ts';
import {
  KOTLIN_KEYWORDS,
  docLines,
  enumCases,
  optionalUnknown,
  q,
  specHeader,
  upperCamel,
  upperSnake,
  type ModuleSpec,
  type ModuleSpecField,
  type ModuleSpecType,
  type ModuleSpecUnion,
} from './types.ts';

function kotlinType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return 'String';
    case 'number':
      return 'Double';
    case 'int':
      return 'Long';
    case 'boolean':
      return 'Boolean';
    case 'unknown':
      return 'Any?';
    case 'void':
      return 'Unit';
    case 'nullable':
      return `${kotlinType(t.of)}?`;
    case 'array':
      return `List<${kotlinType(t.of)}>`;
    case 'map':
      return `Map<String, ${kotlinType(t.of)}>`;
    default:
      return t.name;
  }
}

/** Kotlin: a reader expression for value `v` of type `t` (JS values: Double, String, Boolean, List, Map, null). */
function kotlinRead(t: ModuleSpecType, v: string, spec: ModuleSpec): string {
  switch (t.t) {
    case 'string':
      return `BakeNativeGenerated.string(${v})`;
    case 'number':
      return `BakeNativeGenerated.double(${v})`;
    case 'int':
      return `BakeNativeGenerated.long(${v})`;
    case 'boolean':
      return `BakeNativeGenerated.boolean(${v})`;
    case 'unknown':
      return v;
    case 'nullable':
      return `${v}?.let { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'array':
      return `BakeNativeGenerated.list(${v}, ${q(tsType(spec, t))}) { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'map':
      return `BakeNativeGenerated.map(${v}, ${q(tsType(spec, t))}) { jsValue -> ${kotlinRead(t.of, 'jsValue', spec)} }`;
    case 'void':
      return 'Unit';
    default:
      return `${t.name}.fromJS(${v})`;
  }
}

function kotlinWrite(t: ModuleSpecType, v: string): string {
  switch (t.t) {
    case 'string':
    case 'boolean':
    case 'unknown':
      return v;
    case 'number':
      return v;
    case 'int':
      return `${v}.toDouble()`;
    case 'void':
      return 'null';
    case 'nullable':
      return `${v}?.let { jsValue -> ${kotlinWrite(t.of, 'jsValue')} }`;
    case 'array':
      return `${v}.map { jsValue -> ${kotlinWrite(t.of, 'jsValue')} }`;
    case 'map':
      return `${v}.mapValues { (_, jsValue) -> ${kotlinWrite(t.of, 'jsValue')} }`;
    default:
      return `${v}.toJS()`;
  }
}

const kotlinId = (s: string): string => (KOTLIN_KEYWORDS.has(s) ? `\`${s}\`` : s);

/** A record's fields written into a map under construction (`put`), absent optional ones left out. */
function kotlinPuts(fields: ModuleSpecField[], indent: string, self = ''): string {
  return fields
    .map((f) => {
      const v = `${self}${kotlinId(f.name)}`;
      return f.type.t === 'nullable'
        ? `${indent}${v}?.let { put(${q(f.name)}, ${kotlinWrite(f.type.of, 'it')}) }\n`
        : optionalUnknown(f)
          ? `${indent}${v}?.let { put(${q(f.name)}, it) }\n`
          : `${indent}put(${q(f.name)}, ${kotlinWrite(f.type, v)})\n`;
    })
    .join('');
}

/**
 * A tagged union as a sealed interface: a data class per case (a data object for a case without
 * fields), read and written as one JS object (the tag and the case's fields).
 */
function kotlinUnion(spec: ModuleSpec, u: ModuleSpecUnion): string {
  const L: string[] = [];
  const tags = u.cases.map((c) => quoteTs(c.value)).join(' | ');
  L.push(
    `\n${docLines('', '//', u.doc, [`Tagged by \`${u.tag}\`.`])}sealed interface ${u.name} {\n    fun toJS(): Map<String, Any?>\n`,
  );
  for (const c of u.cases) {
    const cls = upperCamel(c.value);
    L.push(`\n${docLines('    ', '//', c.doc)}`);
    if (!c.fields.length) {
      L.push(
        `    data object ${cls} : ${u.name} {\n        override fun toJS(): Map<String, Any?> = mapOf(${q(u.tag)} to ${q(c.value)})\n    }\n`,
      );
      continue;
    }
    L.push(`    data class ${cls}(\n`);
    for (const f of c.fields)
      L.push(
        `        val ${kotlinId(f.name)}: ${kotlinType(f.type)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = null' : ''},\n`,
      );
    L.push(
      `    ) : ${u.name} {\n        override fun toJS(): Map<String, Any?> = buildMap {\n            put(${q(u.tag)}, ${q(c.value)})\n${kotlinPuts(c.fields, '            ', `this@${cls}.`)}        }\n    }\n`,
    );
  }
  L.push(
    `\n    companion object {\n        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'union', name: u.name }))}\n`,
  );
  L.push(`        private const val TAG_TYPE_SCRIPT = ${q(tags)}\n`);
  L.push(`        private val TAGS = setOf(${u.cases.map((c) => q(c.value)).join(', ')})\n\n`);
  L.push(
    `        fun fromJS(value: Any?): ${u.name} {\n            val o = BakeNativeGenerated.record(value, ${q(u.name)}, TYPE_SCRIPT)\n`,
  );
  L.push(
    `            val tag = BakeNativeGenerated.field(o, ${q(u.name)}, ${q(u.tag)}, false) { jsValue -> if (jsValue is String && jsValue in TAGS) jsValue else throw BakeNativeGenerated.mismatch(TAG_TYPE_SCRIPT, jsValue) }\n`,
  );
  L.push(`            return when (tag) {\n`);
  for (const c of u.cases) {
    const cls = upperCamel(c.value);
    if (!c.fields.length) {
      L.push(`                ${q(c.value)} -> ${cls}\n`);
      continue;
    }
    L.push(`                ${q(c.value)} -> ${cls}(\n`);
    for (const f of c.fields) {
      L.push(
        `                    ${kotlinId(f.name)} = BakeNativeGenerated.field(o, ${q(u.name)}, ${q(f.name)}, ${f.optional}) { jsValue -> ${kotlinRead(f.type, 'jsValue', spec)} },\n`,
      );
    }
    L.push(`                )\n`);
  }
  L.push(
    `                else -> throw BakeNativeGenerated.mismatch(TAG_TYPE_SCRIPT, tag)\n            }\n        }\n    }\n}\n`,
  );
  return L.join('');
}

/** `<Name>Spec.kt`: data classes, enums, the abstract class and its glue, in `pkg`. */
export function kotlinSpec(
  spec: ModuleSpec,
  pkg: string,
  { source = `${spec.name}.native.ts` }: { source?: string } = {},
): string {
  const L: string[] = [];
  L.push(specHeader('//', source));
  L.push(`@file:Suppress("RedundantSuppression", "unused", "UNCHECKED_CAST")\n\npackage ${pkg}\n\n`);
  L.push(
    `import com.bakenative.modules.BakeNativeGenerated\nimport com.bakenative.modules.BakeNativeMember\nimport com.bakenative.modules.BakeNativeSpecModule\n`,
  );
  if (spec.members.some((m) => m.kind === 'event')) L.push(`import com.bakenative.modules.BakeNativeSubscription\n`);
  for (const e of spec.enums) {
    const cases = enumCases(e, upperSnake, 'Kotlin');
    L.push(
      `\n${docLines('', '//', e.doc)}enum class ${e.name}(val raw: String) {\n${cases.map((c) => `    ${c.id}(${q(c.raw)}),\n`).join('')}    ;\n\n`,
    );
    L.push(`    fun toJS(): Any = raw\n\n    companion object {\n`);
    L.push(`        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'enum', name: e.name }))}\n`);
    L.push(
      `        fun fromJS(value: Any?): ${e.name} = entries.firstOrNull { it.raw == value } ?: throw BakeNativeGenerated.mismatch(TYPE_SCRIPT, value)\n    }\n}\n`,
    );
  }
  for (const r of spec.records) {
    L.push(`\n${docLines('', '//', r.doc)}data class ${r.name}(\n`);
    for (const f of r.fields)
      L.push(
        `    val ${kotlinId(f.name)}: ${kotlinType(f.type)}${f.type.t === 'nullable' || optionalUnknown(f) ? ' = null' : ''},\n`,
      );
    // An absent optional field stays absent on the way back (as on the Apple and Rust hosts).
    L.push(`) {\n    fun toJS(): Map<String, Any?> = buildMap {\n`);
    L.push(kotlinPuts(r.fields, '        ', `this@${r.name}.`));
    L.push(
      `    }\n\n    companion object {\n        const val TYPE_SCRIPT = ${q(tsType(spec, { t: 'record', name: r.name }))}\n`,
    );
    L.push(
      `        fun fromJS(value: Any?): ${r.name} {\n            val o = BakeNativeGenerated.record(value, ${q(r.name)}, TYPE_SCRIPT)\n`,
    );
    L.push(`            return ${r.name}(\n`);
    for (const f of r.fields) {
      L.push(
        `                ${kotlinId(f.name)} = BakeNativeGenerated.field(o, ${q(r.name)}, ${q(f.name)}, ${f.optional}) { jsValue -> ${kotlinRead(f.type, 'jsValue', spec)} },\n`,
      );
    }
    L.push(`            )\n        }\n    }\n}\n`);
  }
  for (const u of spec.unions) L.push(kotlinUnion(spec, u));
  L.push(
    `\n/**\n${docLines(
      ' ',
      '*',
      spec.doc,
      spec.throws.map((t) => `@throws ${t}`),
    )} *\n * \`native.${spec.name}\`: extend it with a class that implements the members. Its dependencies\n * are constructor parameters.\n */\n`,
  );
  L.push(`abstract class ${spec.name}Spec : BakeNativeSpecModule(${q(spec.name)}) {\n`);
  for (const m of spec.members) {
    L.push(
      `    /**\n${docLines('     ', '*', m.doc, [...m.throws.map((t) => `@throws ${t}`), m.kind === 'asyncFunction' ? 'Called on a background thread (use withContext(Dispatchers.Main) for UI work).' : m.kind === 'function' ? 'Called on the JS thread, inside the JS call: post UI work to the main thread without waiting for it.' : m.kind === 'event' ? "Called on the JS thread when JS's first listener comes: start the source, call emit from any thread; cancel the subscription to stop it (after the last listener goes)." : 'Read once, when the module is installed.'])}     */\n`,
    );
    if (m.kind === 'constant') {
      L.push(`    abstract val ${kotlinId(m.name)}: ${kotlinType(m.returns)}\n\n`);
      continue;
    }
    if (m.kind === 'event') {
      const value = m.returns.t === 'void' ? '()' : `(${kotlinType(m.returns)})`;
      L.push(`    abstract fun ${kotlinId(m.name)}(emit: ${value} -> Unit): BakeNativeSubscription\n\n`);
      continue;
    }
    const params = m.params.map((p) => `${kotlinId(p.name)}: ${kotlinType(p.type)}`).join(', ');
    const ret = m.returns.t === 'void' ? '' : `: ${kotlinType(m.returns)}`;
    L.push(`    abstract ${m.kind === 'asyncFunction' ? 'suspend ' : ''}fun ${kotlinId(m.name)}(${params})${ret}\n\n`);
  }
  L.push(`    final override fun members(): List<BakeNativeMember> = listOf(\n`);
  for (const m of spec.members) {
    const params = m.params
      .map((p) => `BakeNativeMember.Parameter(${q(p.name)}, ${q(paramType(spec, p))}, ${p.optional})`)
      .join(', ');
    const ret = q(tsType(spec, m.returns));
    if (m.kind === 'constant') {
      L.push(
        `        BakeNativeGenerated.constant(${q(m.name)}, ${ret}) { ${kotlinWrite(m.returns, kotlinId(m.name))} },\n`,
      );
      continue;
    }
    if (m.kind === 'event') {
      const emitted =
        m.returns.t === 'void' ? `{ emit(null) }` : `{ jsValue -> emit(${kotlinWrite(m.returns, 'jsValue')}) }`;
      L.push(`        BakeNativeGenerated.event(${q(m.name)}, ${ret}) { emit -> ${kotlinId(m.name)} ${emitted} },\n`);
      continue;
    }
    const decoded = m.params.map(
      (p, i) => `BakeNativeGenerated.argument(jsArgs, ${i}) { jsValue -> ${kotlinRead(p.type, 'jsValue', spec)} }`,
    );
    const call = `${kotlinId(m.name)}(${decoded.join(', ')})`;
    const fn = m.kind === 'asyncFunction' ? 'asyncFunction' : 'function';
    const body = m.returns.t === 'void' ? `${call}; null` : `${kotlinWrite(m.returns, call)}`;
    L.push(`        BakeNativeGenerated.${fn}(${q(m.name)}, listOf(${params}), ${ret}) { jsArgs -> ${body} },\n`);
  }
  L.push(`    )\n}\n`);
  return L.join('');
}
