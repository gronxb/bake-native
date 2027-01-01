# mutants.py <head> <logs> <target dir>: one wrong change at a time; caught = a test of the commit fails. A text that the code does not have is named, never counted.
import subprocess,sys,os
H,L,T=map(os.path.abspath,sys.argv[1:4]); F='native/rust/crates/bake-wasm/src/first_screen.rs'; C='packages/cli/src/first-screen-empty.ts'; B='packages/cli/src/build-preview.ts'; M0='native/rust/crates/bake-css-lint/src/main.rs'; K='tools/ci-css-lint.ts'; V='packages/cli/cli/config/cli-args.ts'
M=[('control, no change',F,'',''),
('text never counts',F,'if n.text.as_deref().is_some_and(','if false && n.text.as_deref().is_some_and('),
('transparent text counts',F,'&& (visible(style.inherited.color) ||','&& (true || visible(style.inherited.color) ||'),
('text shadow ignored',F,'css.fx.text_shadow.layers().next().is_some()','css.fx.text_shadow.layers().next().is_none() && false'),
('font size 0 counts',F,'&& style.inherited.font_size > 0.0',''),
('running animation ignored',F,'!self.doc.motion.is_empty() || ',''),
('route values ignored',F,' || !self.detected_params.is_empty()',''),
('native size not assumed',F,'        self.assume_native_sizes();\n',''),
('dark as light',F,'set_environment(dark,','set_environment(false,'),
('insets not used',F,'set_root_insets(top, right, bottom, left)','set_root_insets(0.0 * top, 0.0 * right, 0.0 * bottom, 0.0 * left)'),
('z-index does not put above',F,'style.z_index > 0 || style.order != 0 || n.kind == Tag::Modal','style.order != 0 || n.kind == Tag::Modal'),
('order does not put above',F,'style.z_index > 0 || style.order != 0 || n.kind == Tag::Modal','style.z_index > 0 || n.kind == Tag::Modal'),
('a modal is not above',F,' || n.kind == Tag::Modal;',';'),
('negative z-index ignored',F,'style.z_index < 0 || style.order != 0','style.order != 0'),
('order ignored in below',F,'style.z_index < 0 || style.order != 0','style.z_index < 0'),
('raised boxes forgotten',F,'(last || !self.raised)','(last || true)'),
('a flow box hides',F,'let last = raised && !self.above;','let last = !self.above;'),
('the clip of a cover ignored',F,'intersect(rect, around.clip)','rect'),
('cover with opacity',F,' && style.opacity >= 1.0',''),
('cover with a transform',F,'!style.establishes_fixed_cb()','true'),
('cover with an empty clip-path',F,' && !style.clip_path_empty',''),
('round cover',F,'plain && square &&','plain &&'),
('translucent cover',F,' && color >> 24 == 255',''),
('background-clip of a cover',F,' && style.background_clip == 0',''),
('right-to-left scroller',F,'(style.overflow_x > 1 && style.inherited.direction == 1)','false'),
('a list starts at its start',F,'|| n.effective_view_kind() == VIEW_KIND_LIST',''),
('boxes outside count',F,'(around.scrolls || !self.is_outside(rect))','true'),
('hidden boxes count',F,'if style.inherited.visibility != 1 {','if true {'),
('children of a hidden box ignored',F,'if n.removed ||','if style.inherited.visibility == 1 || n.removed ||'),
('opacity 0 counts',F,' || style.opacity <= 0.0',''),
('scale 0 counts',F,' || t.a * t.d - t.b * t.c == 0.0',''),
('shadow ignored',F,'            || style.shadow.is_visible()\n            || css.is_some_and(|css| css.fx.box_shadow.iter().any(|shadow| shadow.color.a > 0.0))\n','\n'),
('outline ignored',F,'            (style.outline_width, style.outline_color),\n',''),
('ring ignored',F,'            (style.ring_width, style.ring_color),\n',''),
('image without a size ignored',F,'if (rect.w <= 0.0 || rect.h <= 0.0) && !zero','if false && !zero'),
('image counts never',F,'VIEW_KIND_IMAGE | VIEW_KIND_CUSTOM |','VIEW_KIND_CUSTOM |'),
('a canvas counts',F,'VIEW_KIND_CUSTOM if n.custom_type_id() == CUSTOM_TYPE_CANVAS =>','VIEW_KIND_CUSTOM if false =>'),
('hidden header counts',F,'(!payload().contains("\\"hidden\\":true")).then_some(ANYWHERE)','Some(ANYWHERE)'),
('svg with no fill counts',F,'let clear = plain && has_no_fill(part);','let clear = false && plain && has_no_fill(part);'),
('stroke of an svg ignored',F,'["stroke", "class",','["class",'),
('class of an svg ignored',F,'["stroke", "class",','["stroke",'),
('text never sticks out (one word)',F,'let out = (widest - rect.w).max(0.0);','let out = 0.0 * widest;'),
('text never sticks out (more words)',F,' || (widest > rect.w && !one_word)',' || (false && !one_word)'),
('low text boxes',F,'rect.h < font.font_size || ',''),
('color difference of 1 ignored',F,"        } else if color != self.base {\n","        } else if (color & 0xfcfcfc) != (self.base & 0xfcfcfc) {\n"),
('light-only screens judged dark',M0,'if dark && one["lightOnly"] == true','if false && one["lightOnly"] == true'),
('insets dropped',C,'insets: [59, 0, 34, 0]','insets: [0, 0, 0, 0]'),
('phone size for desktop',C,"target === 'ios' || target === 'android'","true"),
('lightOnly never given',C,'lightOnly: Boolean(mockBn._stats.readsColorScheme)','lightOnly: false'),
('allowEmptyFirstScreen ignored',B,'!opts.allowEmptyFirstScreen && ',''),
('allowEmptyFirstScreen not passed from the config',V,'    allowEmptyFirstScreen: config?.config.allowEmptyFirstScreen,\n',''),
('reported next to another refusal',B,' && !failClosed(errors, opts.root).length',''),
('rule never runs',B,'errors.push(...emptyFirstScreens(bakedScreens, target, vp))','void emptyFirstScreens'),
('key without the files',K,"hash.update(JSON.stringify([file, bytes.length])).update(bytes);","hash.update(JSON.stringify([file, bytes.length]));"),
('key without compat.json',K,"['packages/core/compat.json']","[]"),
('key without the variables',K,"    ...buildVariables(process.env),\n",""),
('key without the processor',K,"${process.platform} ${process.arch} ","${process.platform} "),
('key without the C library',K,", libc: answer('ldd', '--version')",""),
('key without the config of the cargo folder',K,"    config: config.map((path) => readFileSync(path, 'utf8')).join('\\n'),\n",""),
('unknown files do not fail',K,'if (unknown?.length) {','if (false && unknown?.length) {')]
env={**os.environ,'BAKE_CSS_LINT':T+'/mut-lint'}; res=[]
VT='pnpm exec vitest run packages/cli/src/first-screen-empty.test.ts tests/fail-closed/first-screen-empty.test.ts tests/fail-closed/renderer-first-screen.test.ts tests/bake-config/bake-config.test.ts'
def sh(c,log): return subprocess.run(c,shell=True,cwd=H,env=env,stdout=log,stderr=log).returncode
X=f'--locked --manifest-path native/rust/Cargo.toml --target-dir {T}'
for n,(name,f,a,b) in enumerate(M):
    p=f'{H}/{f}'; src=open(p).read()
    if a and src.count(a)!=1: res.append((name,f'NOT APPLIED: text is {src.count(a)} times in the code')); print(*res[-1],sep=' | ',flush=True); continue
    try:
        if a: open(p,'w').write(src.replace(a,b))
        with open(f'{L}/mutant-{n}.log','w') as log:
            if f==K: r='caught (vitest)' if sh('pnpm exec vitest run tools/ci-css-lint.test.ts',log) else 'SURVIVED (vitest)'
            elif f.endswith('.rs') or not a:
                if sh(f'cargo build {X} -p bake-css-lint --bin bake-css-lint && cp {T}/debug/bake-css-lint {T}/mut-lint',log): r='NO RESULT: does not compile'
                elif a and sh(f'cargo test {X} -p bake-wasm -p bake-css-lint',log): r='caught (cargo)'
                else:
                    c=0 if a else sh(f'cargo test {X} -p bake-wasm -p bake-css-lint',log); v=sh(VT,log); r='caught (vitest)' if v or c else 'SURVIVED'
            else:
                if sh(f'cargo build {X} -p bake-css-lint --bin bake-css-lint && cp {T}/debug/bake-css-lint {T}/mut-lint && pnpm exec nx run bake-native:build --skip-nx-cache',log): r='NO RESULT: no build'
                else: r='caught (vitest)' if sh(VT,log) else 'SURVIVED'
    finally:
        open(p,'w').write(src)
        if f.endswith('.ts') and f!=K:
            with open(f'{L}/mutant-restore.log','w') as log: sh('pnpm exec nx run bake-native:build --skip-nx-cache',log)
    res.append((name,r)); print(name,'|',r,flush=True)
subprocess.run('git status --short',shell=True,cwd=H); print('caught',sum(r.startswith('caught') for _,r in res),'survived',sum(r.startswith('SURVIVED') for _,r in res[1:]),'no result',sum(r.startswith('NO') for _,r in res)); assert res[0][1].startswith('SURVIVED'),'the unchanged code fails: no mutant result counts'
