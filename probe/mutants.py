# mutants.py <tree>: one build with every wrong change, chosen at run time by BAKE_MUT.
import sys; T=sys.argv[1]+'/native/rust/crates/'
def sub(f,a,b,n=1):
    s=open(T+f).read(); assert s.count(a)>=1,(f,a); open(T+f,'w').write(s.replace(a,b,n))
def after(f,a,b): sub(f,a,a+b)
open(T+'bake-css/src/lib.rs','a').write('\npub fn mutant(name: &str) -> bool { std::env::var("BAKE_MUT").is_ok_and(|m| m == name) }\n')
m='bake_css::mutant'
names={'ios':'CHostVTable','android':'AndroidHostBridge','mock':'MockHostConfig','callbacks':'HostCallbacks','studio':'StudioHost'}
flip=' || '.join(f'({m}("{k}-const") && std::any::type_name::<H>().contains("{v}"))' for k,v in names.items())
sub('bake-core/src/doc.rs','doc.css.set_fine_pointer(H::HAS_FINE_POINTER);',f'doc.css.set_fine_pointer(({m}("not-copied") || H::HAS_FINE_POINTER) ^ ({m}("inverted") || {flip}));')
E='bake-core/src/css_bridge/engine.rs'; on=' self.env.has_fine_pointer = true; '
after(E,'self.env.color_scheme = scheme;',f'\nif {m}("environment-reset") || (dark && {m}("dark-reset")) {{{on}}}')
after(E,'self.env.root_font_size = next;',f'\nif {m}("font-reset") {{{on}}}')
after(E,'self.env.safe_area = next;',f'\nif {m}("safe-area-reset") {{{on}}}')
after(E,'pub fn replace_stylesheet(&mut self, css: &str) {',f'\nif {m}("replace-reset") {{{on}}}')
after(E,'pub fn set_stylesheet(&mut self, key: &str, css: &str) -> bool {',f'\nif {m}("sheet-reset") {{{on}}}')
after(E,'pub fn add_stylesheet(&mut self, css: &str) -> bool {',f'\nif {m}("load-reset") {{{on}}}')
after(E,'pub(crate) fn observe_inline_style(&mut self) {',f'\nif {m}("inline-reset") {{{on}}}')
after(E,'\n        env.viewport_height = h as f64;',f'\nif {m}("modal-not-copied") {{ env.has_fine_pointer = true; }}')
s=open(T+E).read(); i=s.index('scope.modal = Some(Built::new('); s=s[:i]+s[i:].replace('env, self.host',f'bake_css::MediaEnvironment {{ has_fine_pointer: env.has_fine_pointer || {m}("modal-scope"), ..env }}, self.host',1)
i=s.index('scope.window = Some(Built::new('); s=s[:i]+s[i:].replace('self.env, self.host',f'bake_css::MediaEnvironment {{ has_fine_pointer: self.env.has_fine_pointer || {m}("page-scope"), ..self.env }}, self.host',1); open(T+E,'w').write(s)
D='bake-core/src/doc/media.rs'
after(D,'let (mut env, _) = self.css.environment();',f'\nif {m}("match-media") {{ env.has_fine_pointer = true; }}')
after(D,'pub fn watch_media(&mut self, on: bool) {',f'\nif {m}("listener-reset") {{ self.css.set_fine_pointer(true); }}')
after('bake-core/src/baked.rs','let params = params_str.map(parse_screen_params_json).unwrap_or_default();',f'\nif {m}("file-reset") {{ doc.css.set_fine_pointer(true); }}')
F='bake-css/src/media/features.rs'; x='crate::mutant'
sub(F,'"hover" | "any-hover" => (&["none", "hover"], pick(env.has_fine_pointer,',f'"hover" | "any-hover" => (&["none", "hover"], pick((env.has_fine_pointer ^ {x}("hover-mixed-up")) || (name == "any-hover" && {x}("any-hover-fixed")),')
sub(F,'pick(env.has_fine_pointer, &["fine"], &["coarse"])',f'pick((env.has_fine_pointer ^ {x}("pointer-mixed-up")) || (name == "any-pointer" && {x}("any-pointer-fixed")), &["fine"], if {x}("no-pointer") {{ &["none"] }} else {{ &["coarse"] }})')
U='bake-core/src/doc/touch.rs'
after(U,'self.input.set_active(next);',f'\nif {m}("tap-hovers") && !next.is_null() {{ self.input.set_hover(next); }}\nif {m}("tap-hovers-while-held") {{ self.input.set_hover(next); }}')
