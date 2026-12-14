import {
  abiArg,
  rsCase,
  rsIdent,
  typeText,
  viewBanner,
  viewSnake,
  type ViewSpec,
  type ViewValueType,
} from './types.ts';

const rsType = (t: ViewValueType | null): string =>
  t === null
    ? '()'
    : t.kind === 'string'
      ? 'String'
      : t.kind === 'number'
        ? 'f64'
        : t.kind === 'boolean'
          ? 'bool'
          : t.name;

const rsLit = (t: ViewValueType, v: any): string =>
  t.kind === 'enum'
    ? `${t.name}::${rsCase(v)}`
    : t.kind === 'string'
      ? `${JSON.stringify(v)}.to_owned()`
      : t.kind === 'number'
        ? Number.isInteger(v)
          ? `${v}.0`
          : String(v)
        : String(v);

const rsDecode = (t: ViewValueType, x: string): string => {
  if (t.kind === 'string') return `match ${x} { ViewArg::Text(s) => Some(s.clone()), _ => None }`;
  if (t.kind === 'number') return `match ${x} { ViewArg::Number(n) => Some(*n), _ => None }`;
  if (t.kind === 'boolean') return `match ${x} { ViewArg::Bool(b) => Some(*b), _ => None }`;
  return `match ${x} { ViewArg::Number(n) => ${t.name}::from_index(*n), _ => None }`;
};

const rsEncode = (t: ViewValueType, x: string): string => {
  if (t.kind === 'string') return `ViewArg::Text(${x}.clone())`;
  if (t.kind === 'number') return `ViewArg::Number(${x})`;
  if (t.kind === 'boolean') return `ViewArg::Bool(${x})`;
  return `ViewArg::Number(${x} as u32 as f64)`;
};

/** Rust hosts: the `extern "C"` command entry points the JSI glue calls (`BAKE_VIEWS_RUST_HOST` in
 *  <Name>ViewJSI.h) and the install of that glue on a runtime. */
function rustEntryPoints(L: string[], v: ViewSpec) {
  const ns = viewSnake(v.name);
  L.push('');
  L.push(`// Rust hosts (Windows): the JSI host functions of ${v.name}ViewJSI.h (compiled with BAKE_VIEWS_RUST_HOST)`);
  L.push(`// convert their arguments and call these entry points, which post the typed call to the host's main`);
  L.push(`// thread (\`ViewHost\`); the host runs it on its \`ViewRegistry\` (\`ViewCall::run\`).`);
  v.commands.forEach((c, i) => {
    const args = c.parameters.map(abiArg);
    L.push(`#[unsafe(no_mangle)]`);
    L.push(
      `pub unsafe extern "C" fn bake_view_${ns}_${viewSnake(c.name)}(host: *const std::ffi::c_void, node: i64${args.map((a) => `, ${a.rs}`).join('')}, promise: *mut std::ffi::c_void) {`,
    );
    L.push(
      `    unsafe { bake_runtime::native_views::ViewHost::enter(host, NAME, ${i}, node, vec![${args.map((a) => a.arg).join(', ')}], promise) }`,
    );
    L.push(`}`);
  });
  L.push('');
  L.push(`unsafe extern "C" {`);
  L.push(
    `    fn bake_view_${ns}_install(engine: *mut std::ffi::c_void, host: *const std::ffi::c_void, release: unsafe extern "C" fn(*const std::ffi::c_void)) -> bool;`,
  );
  L.push(`}`);
  L.push('');
  L.push(
    `/// Installs native.$views.${v.name}.* on a runtime (\`Modules::on_engine\`, the JS thread) for a Rust host whose`,
  );
  L.push(
    `/// build compiles ${v.name}ViewJSI.h with BAKE_VIEWS_RUST_HOST. False when the engine is not an BakeNative one.`,
  );
  L.push(
    `pub fn install_jsi(engine: *mut std::ffi::c_void, host: std::sync::Arc<bake_runtime::native_views::ViewHost>) -> bool {`,
  );
  L.push(
    `    unsafe { bake_view_${ns}_install(engine, host.into_raw(), bake_runtime::native_views::ViewHost::release_raw) }`,
  );
  L.push(`}`);
}

export function rustView(v: ViewSpec, source: string): string {
  const L = [viewBanner('//', v, source)];
  L.push(`//! ${v.doc || v.name}: implement [\`${v.name}View\`] and register it with`);
  L.push(`//! \`bake_runtime::native_views::ViewRegistry::register::<${v.name}Spec<YourView>>\`. Generated: the typed`);
  L.push(`//! decode of the core's \`ViewProps\` record (by slot), the change check, the typed emitters and`);
  L.push(`//! the command entry points (called from the JSI host functions, ${v.name}ViewJSI.h).`);
  L.push(`#![allow(clippy::all, unused_variables, dead_code)]`);
  L.push('');
  L.push(`use bake_runtime::native_views::{CommandArgs, Emitter, NativeView, Promise, ViewArg, ViewError};`);
  L.push('');
  L.push(`pub const NAME: &str = ${JSON.stringify(v.name)};`);
  L.push(`pub const SIGNATURE: &str = ${JSON.stringify(v.signature)};`);
  if (v.interactive) L.push(`pub const INTERACTIVE: bool = true;`);
  if (v.permissions.length)
    L.push(`pub const PERMISSIONS: &[&str] = &[${v.permissions.map((p) => JSON.stringify(p)).join(', ')}];`);
  L.push('');
  for (const t of v.types) {
    if (t.kind === 'enum') {
      L.push(`#[derive(Clone, Copy, Debug, PartialEq, Eq)]`);
      L.push(`pub enum ${t.name} {`);
      t.cases.forEach((c, i) => L.push(`    ${rsCase(c)} = ${i},`));
      L.push(`}`);
      L.push(`impl ${t.name} {`);
      L.push(`    pub fn from_index(i: f64) -> Option<Self> {`);
      L.push(`        match i as i64 {`);
      t.cases.forEach((c, i) => L.push(`            ${i} => Some(Self::${rsCase(c)}),`));
      L.push(`            _ => None,`);
      L.push(`        }`);
      L.push(`    }`);
      L.push(`}`);
    } else {
      L.push(`#[derive(Clone, Debug, PartialEq)]`);
      L.push(`pub struct ${t.name} {`);
      for (const f of t.fields) L.push(`    pub ${rsIdent(f.name)}: ${rsType(f.type)},`);
      L.push(`}`);
    }
  }
  L.push('');
  L.push(`/// The props, decoded (absent values are the spec defaults).`);
  L.push(`#[derive(Clone, Debug, PartialEq)]`);
  L.push(`pub struct ${v.name}Props {`);
  for (const p of v.props)
    L.push(`    pub ${rsIdent(p.name)}: ${p.default === undefined ? `Option<${rsType(p.type)}>` : rsType(p.type)},`);
  L.push(`}`);
  L.push(`impl Default for ${v.name}Props {`);
  L.push(`    fn default() -> Self {`);
  L.push(
    `        Self { ${v.props.map((p) => `${rsIdent(p.name)}: ${p.default === undefined ? 'None' : rsLit(p.type, p.default)}`).join(', ')} }`,
  );
  L.push(`    }`);
  L.push(`}`);
  L.push(`impl ${v.name}Props {`);
  L.push(`    /// From the \`ViewProps\` values in slot order.`);
  L.push(`    pub fn decode(values: &[ViewArg]) -> Self {`);
  L.push(`        let mut p = Self::default();`);
  v.props.forEach((p, i) => {
    if (p.default === undefined)
      L.push(`        if let Some(v) = values.get(${i}) { p.${rsIdent(p.name)} = ${rsDecode(p.type, 'v')}; }`);
    else
      L.push(
        `        if let Some(v) = values.get(${i}).and_then(|v| ${rsDecode(p.type, 'v')}) { p.${rsIdent(p.name)} = v; }`,
      );
  });
  L.push(`        p`);
  L.push(`    }`);
  L.push(`}`);
  L.push('');
  L.push(`/// ${v.name}: implement the setters and commands; \`make_view\` creates the platform view.`);
  L.push(`pub trait ${v.name}View: Send + 'static {`);
  L.push(`    type View: 'static;`);
  L.push(`    fn make_view(&mut self, events: ${v.name}Events) -> Self::View;`);
  for (const p of v.props)
    L.push(
      `    fn set_${viewSnake(p.name)}(&mut self, view: &mut Self::View, value: ${p.default === undefined ? `Option<${rsType(p.type)}>` : rsType(p.type)}) {}`,
    );
  L.push(`    fn props_updated(&mut self, view: &mut Self::View) {}`);
  for (const c of v.commands) {
    L.push(
      `    fn ${viewSnake(c.name)}(&mut self, view: &mut Self::View${c.parameters.map((p) => `, ${rsIdent(p.name)}: ${rsType(p.type)}`).join('')}, promise: Promise<${rsType(c.returns)}>) {`,
    );
    L.push(`        promise.reject(ViewError::unimplemented("${v.name}.${c.name}"));`);
    L.push(`    }`);
  }
  L.push(`}`);
  L.push('');
  L.push(`/// The view's typed events (any thread).`);
  L.push(`#[derive(Clone)]`);
  L.push(`pub struct ${v.name}Events(pub Emitter);`);
  L.push(`impl ${v.name}Events {`);
  v.events.forEach((e, slot) => {
    if (e.payload) {
      L.push(`    pub fn ${viewSnake(e.name.slice(2))}(&self, event: &${e.payload.name}) {`);
      L.push(
        `        self.0.emit(${slot}, &[${e.payload.fields.map((f) => rsEncode(f.type, `event.${rsIdent(f.name)}`)).join(', ')}]);`,
      );
      L.push(`    }`);
    } else L.push(`    pub fn ${viewSnake(e.name.slice(2))}(&self) { self.0.emit(${slot}, &[]); }`);
  });
  L.push(`}`);
  L.push('');
  L.push(`/// The generated half of the view: the registry drives it.`);
  L.push(`pub struct ${v.name}Spec<T: ${v.name}View> { pub imp: T }`);
  L.push(`impl<T: ${v.name}View> NativeView for ${v.name}Spec<T> {`);
  L.push(`    type View = (T::View, ${v.name}Props);`);
  L.push(`    const NAME: &'static str = NAME;`);
  L.push(`    const SIGNATURE: &'static str = SIGNATURE;`);
  L.push(
    `    const COMMANDS: &'static [&'static str] = &[${v.commands.map((c) => JSON.stringify(c.name)).join(', ')}];`,
  );
  L.push(`    fn make_view(&mut self, emitter: Emitter) -> Self::View {`);
  L.push(`        (self.imp.make_view(${v.name}Events(emitter)), ${v.name}Props::default())`);
  L.push(`    }`);
  L.push(`    fn apply(&mut self, view: &mut Self::View, values: &[ViewArg], first: bool) {`);
  L.push(`        let next = ${v.name}Props::decode(values);`);
  L.push(`        let (v, last) = view;`);
  for (const p of v.props) {
    const id = rsIdent(p.name);
    L.push(
      `        if first || last.${id} != next.${id} { self.imp.set_${viewSnake(p.name)}(v, next.${id}.clone()); }`,
    );
  }
  L.push(`        *last = next;`);
  L.push(`        self.imp.props_updated(v);`);
  L.push(`    }`);
  L.push(`    fn command(&mut self, view: &mut Self::View, command: usize, args: CommandArgs) {`);
  L.push(`        match command {`);
  v.commands.forEach((c, i) => {
    const decl = c.parameters
      .map(
        (p, j) =>
          `let ${rsIdent(p.name)} = match args.get(${j}).and_then(|a| ${rsDecode(p.type, 'a')}) { Some(x) => x, None => return args.reject_type(${j}, "${typeText(p.type)}") };`,
      )
      .join(' ');
    L.push(
      `            ${i} => { ${decl} let promise = args.promise(); self.imp.${viewSnake(c.name)}(&mut view.0${c.parameters.map((p) => `, ${rsIdent(p.name)}`).join('')}, promise); }`,
    );
  });
  L.push(`            _ => args.reject_unknown(),`);
  L.push(`        }`);
  L.push(`    }`);
  L.push(`}`);
  rustEntryPoints(L, v);
  return L.join('\n') + '\n';
}
