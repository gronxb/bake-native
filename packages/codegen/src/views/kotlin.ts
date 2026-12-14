import { upperFirst, viewBanner, type ViewSpec, type ViewValueType } from './types.ts';

const ktType = (t: ViewValueType | null): string =>
  t === null
    ? 'Unit'
    : t.kind === 'string'
      ? 'String'
      : t.kind === 'number'
        ? 'Double'
        : t.kind === 'boolean'
          ? 'Boolean'
          : t.name;

const ktCase = (c: string): string => c.replace(/-/g, '_').toUpperCase();

const ktLit = (t: ViewValueType, v: any): string =>
  t.kind === 'enum'
    ? `${t.name}.${ktCase(v)}`
    : t.kind === 'number'
      ? Number.isInteger(v)
        ? `${v}.0`
        : String(v)
      : JSON.stringify(v);

const ktDecode = (t: ViewValueType, x: string, dflt: any): string => {
  const or = dflt === undefined ? '' : ` ?: ${ktLit(t, dflt)}`;
  if (t.kind === 'string') return `(if (${x}.kind == ViewValueKind.STRING) ${x}.text else null)${or}`;
  if (t.kind === 'number') return `(if (${x}.kind == ViewValueKind.NUMBER) ${x}.number else null)${or}`;
  if (t.kind === 'boolean') return `(if (${x}.kind == ViewValueKind.BOOL) ${x}.flag else null)${or}`;
  return `(if (${x}.kind == ViewValueKind.NUMBER && ${x}.number == ${x}.number.toInt().toDouble()) ${t.name}.entries.getOrNull(${x}.number.toInt()) else null)${or}`;
};

const ktEncode = (t: ViewValueType, slot: number, x: string): string => {
  if (t.kind === 'string') return `ViewValue(${slot}, ViewValueKind.STRING, false, 0.0, ${x})`;
  if (t.kind === 'number') return `ViewValue(${slot}, ViewValueKind.NUMBER, false, ${x}, "")`;
  if (t.kind === 'boolean') return `ViewValue(${slot}, ViewValueKind.BOOL, ${x}, 0.0, "")`;
  return `ViewValue(${slot}, ViewValueKind.NUMBER, false, ${x}.ordinal.toDouble(), "")`;
};

export function kotlinView(v: ViewSpec, source: string): string {
  const commands = v.commands.length > 0;
  const L = [viewBanner('//', v, source)];
  L.push(`package com.bakenative.views.generated`);
  L.push('');
  L.push(`import android.view.View`);
  L.push(`import com.bakenative.abi.ViewValue`);
  L.push(`import com.bakenative.abi.ViewValueKind`);
  L.push(`import com.bakenative.views.BakeNativeNativeView`);
  if (commands) {
    L.push(`import com.bakenative.views.BakeNativePromise`);
    L.push(`import io.github.expo.kolibri.CalledFromNative`);
  }
  L.push('');
  L.push(`/**`);
  L.push(` * ${v.doc || v.name}`);
  L.push(` *`);
  L.push(
    ` * Implement the view by extending this class: makeView(), the setters${commands ? ', the commands' : ''}; call the`,
  );
  L.push(` * emit functions. Generated: the typed decode of the core's ViewProps record (by slot), the change`);
  if (commands) {
    L.push(` * check, the typed event writer, and the command entry points the JSI host functions call through`);
    L.push(` * kolibri (\`@CalledFromNative\`, R8 keeps them and this class's name; ${v.name}ViewJSI.h).`);
  } else {
    L.push(` * check, and the typed event writer.`);
  }
  L.push(` */`);
  if (commands) L.push(`@CalledFromNative(by = "${v.name}ViewJSI.h")`);
  L.push(`abstract class ${v.name}ViewSpec<V : View> : BakeNativeNativeView<V>("${v.name}", "${v.signature}") {`);
  for (const t of v.types) {
    if (t.kind === 'enum') {
      L.push(`    enum class ${t.name} { ${t.cases.map(ktCase).join(', ')} }`);
    } else {
      L.push(`    data class ${t.name}(${t.fields.map((f) => `val ${f.name}: ${ktType(f.type)}`).join(', ')})`);
    }
  }
  if (v.interactive || v.permissions.length) {
    L.push('');
    L.push(`    companion object {`);
    if (v.interactive) L.push(`        const val INTERACTIVE: Boolean = true`);
    if (v.permissions.length)
      L.push(
        `        val PERMISSIONS: List<String> = listOf(${v.permissions.map((p) => JSON.stringify(p)).join(', ')})`,
      );
    L.push(`    }`);
    if (v.interactive) L.push(`    val isInteractive: Boolean = true`);
  }
  L.push('');
  L.push(`    // props (main thread; called only for values that changed, then propsUpdated)`);
  for (const p of v.props)
    L.push(
      `    open fun set${upperFirst(p.name)}(view: V, value: ${ktType(p.type)}${p.default === undefined ? '?' : ''}) {}`,
    );
  L.push(`    open fun propsUpdated(view: V) {}`);
  L.push('');
  if (commands) L.push(`    // commands (main thread; settle the promise once, from any thread)`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `${p.name}: ${ktType(p.type)}`).join(', ');
    L.push(
      `    open fun ${c.name}(view: V${params ? ', ' + params : ''}, promise: BakeNativePromise<${ktType(c.returns)}>) {`,
    );
    L.push(`        promise.reject("E_UNIMPLEMENTED", "${v.name}.${c.name} is not implemented")`);
    L.push(`    }`);
  }
  if (commands) L.push('');
  L.push(`    // events (any thread)`);
  v.events.forEach((e, slot) => {
    const name = `emit${e.name.slice(2)}`;
    if (e.payload)
      L.push(
        `    fun ${name}(view: V, event: ${e.payload.name}) = emit(view, ${slot}, listOf(${e.payload.fields.map((f, i) => ktEncode(f.type, i, `event.${f.name}`)).join(', ')}))`,
      );
    else L.push(`    fun ${name}(view: V) = emit(view, ${slot}, emptyList())`);
  });
  L.push('');
  L.push(`    // generated: the ViewProps values (by slot, copied from the record) -> typed setters`);
  if (v.props.length) {
    L.push(
      `    private data class Props(${v.props.map((p) => `val ${p.name}: ${ktType(p.type)}${p.default === undefined ? '?' : ''}`).join(', ')})`,
    );
    L.push(`    final override fun apply(view: V, props: List<ViewValue>, first: Boolean) {`);
    for (const p of v.props)
      L.push(
        `        var ${p.name}: ${ktType(p.type)}${p.default === undefined ? '? = null' : ` = ${ktLit(p.type, p.default)}`}`,
      );
    L.push(`        for (value in props) {`);
    L.push(`            when (value.slot) {`);
    v.props.forEach((p, i) => L.push(`                ${i} -> ${p.name} = ${ktDecode(p.type, 'value', p.default)}`));
    L.push(`            }`);
    L.push(`        }`);
    L.push(`        val next = Props(${v.props.map((p) => p.name).join(', ')})`);
    L.push(`        @Suppress("UNCHECKED_CAST") val last = state(view) as Props?`);
    for (const p of v.props)
      L.push(`        if (first || last?.${p.name} != next.${p.name}) set${upperFirst(p.name)}(view, next.${p.name})`);
    L.push(`        setState(view, next)`);
    L.push(`        propsUpdated(view)`);
    L.push(`    }`);
  } else {
    L.push(`    final override fun apply(view: V, props: List<ViewValue>, first: Boolean) = propsUpdated(view)`);
  }
  if (commands) L.push('', `    // generated: JSI host functions -> commands (called from C++ through kolibri)`);
  for (const c of v.commands) {
    // An enum crosses JNI as its case index (the C++ side checked the range).
    const params = c.parameters.map((p) => `${p.name}: ${p.type.kind === 'enum' ? 'Int' : ktType(p.type)}`).join(', ');
    L.push(`    @CalledFromNative`);
    L.push(
      `    fun call${upperFirst(c.name)}(node: Long${params ? ', ' + params : ''}, promise: BakeNativePromise<${ktType(c.returns)}>) =`,
    );
    L.push(
      `        onMain(node, promise) { view -> ${c.name}(view${c.parameters.map((p) => `, ${p.type.kind === 'enum' ? `${p.type.name}.entries[${p.name}]` : p.name}`).join('')}, promise) }`,
    );
  }
  L.push(`}`);
  return L.join('\n') + '\n';
}
