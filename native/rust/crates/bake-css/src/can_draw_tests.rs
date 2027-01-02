use super::*;

/// The styles, with short names for the marks, and the page.
fn possible(css: &str) -> (String, PageDoubts) {
    let sheet = possible_styles(css);
    let css = ["draws", "paints", "colored", "displayed", "visible", "opaque", "cut"]
        .iter()
        .fold(sheet.css, |css, mark| css.replace(&format!("@property --bake-{mark}{{syntax:'*';inherits:false}}"), "").replace(&format!("--bake-{mark}:1!important;"), &format!("{};", mark.to_uppercase())));
    let css = css.replace("display:block!important;DISPLAYED;", "BLOCK;");
    (css.replace("BLOCK;VISIBLE;OPAQUE;", "SHOWN;"), sheet.page)
}

fn body_of(css: &str, before: &str, after: &str) -> String {
    let css = possible(css).0;
    css.strip_prefix(before).and_then(|css| css.strip_suffix(after)).expect(&css).to_owned()
}

#[test]
fn every_declaration_is_proven_or_marked() {
    // Alone, and in a condition.
    for (body, alone, conditional) in [
        ("display: none; visibility: hidden; opacity: 0; content: none",
            "display:none;visibility:hidden;opacity:0;content:none;", ""),
        ("opacity: 50%; visibility: visible; display: block", "opacity:50%;visibility:visible;display:block;", "OPAQUE;VISIBLE;BLOCK;"),
        ("display: none !important; opacity: 1 !important", "display:none!important;OPAQUE;", "OPAQUE;"),
        ("display: contents; visibility: inherit; opacity: calc(0)", "BLOCK;OPAQUE;VISIBLE;OPAQUE;",
            "BLOCK;OPAQUE;VISIBLE;OPAQUE;"),
        ("display: list-item; display: -ms-flexbox; display: var(--d)", "DRAWS;DRAWS;DRAWS;", "DRAWS;DRAWS;DRAWS;"),
        ("content: ''; content: \"a b\"", "content:'';content:\"a b\";", "content:'x'!important;content:'x'!important;"),
        ("content: counter(a)", "content:'x'!important;", "content:'x'!important;"),
        ("color: transparent; color: #f000; color: rgb(0 0 0 / 0)", "color:transparent;color:#f000;color:rgb(0 0 0 / 0);", ""),
        ("color: red; color: oklch(0.5 0.1 20)", "color:red;color:oklch(0.5 0.1 20);", "COLORED;COLORED;"),
        ("color: currentcolor; color: CanvasText; color: rgb(from red r g b / 0)", "color:#000;color:#000;color:#000;",
            "COLORED;COLORED;COLORED;"),
        ("background: none; background: 0 0; background-color: transparent", "background:none;background:0 0;background-color:transparent;", ""),
        ("background: #fff; background-color: White", "background:#fff;background-color:White;", "PAINTS;PAINTS;"),
        ("background: #fff url(a.png); background: canvas; background-color: color-mix(in srgb, red, blue)", "PAINTS;PAINTS;PAINTS;",
            "PAINTS;PAINTS;PAINTS;"),
        ("background-color: light-dark(#fff, #fff); background-color: env(a); background: no-such-color", "PAINTS;PAINTS;PAINTS;",
            "PAINTS;PAINTS;PAINTS;"),
        ("border: 0 solid red; border: none; border-width: 0 0px; border-style: none hidden; outline: 0", // All of them.
            "border:0 solid red;border:none;border-width:0 0px;border-style:none hidden;outline:0;", ""),
        ("border: 1px solid; border-width: 0 1px; border-style: solid; border: 0em var(--a); outline: auto", "PAINTS;PAINTS;PAINTS;PAINTS;PAINTS;",
            "PAINTS;PAINTS;PAINTS;PAINTS;PAINTS;"),
        ("outline: none; outline: calc(1px) none; border-top: medium none; border-left: 1px none rgb(0 0 0)",
            "outline:none;outline:calc(1px) none;border-top:medium none;border-left:1px none rgb(0 0 0);", ""),
        ("border: calc(1px) solid red; outline: calc(1px) solid red; border-top: 1px solid rgb(none 0 0); outline: 1px solid rgb(from red none g b)",
            "PAINTS;PAINTS;PAINTS;PAINTS;", "PAINTS;PAINTS;PAINTS;PAINTS;"),
        ("border: var(--a) none; outline: env(a) solid", "PAINTS;PAINTS;", "PAINTS;PAINTS;"),
        ("background: url(none); background: rgb(none 0 0); background: none, url(a.png); background: none red", "PAINTS;PAINTS;PAINTS;PAINTS;",
            "PAINTS;PAINTS;PAINTS;PAINTS;"),
        ("text-decoration: none red; text-decoration: underline rgb(none 0 0); text-decoration-line: none", "PAINTS;PAINTS;text-decoration-line:none;",
            "PAINTS;PAINTS;"),
        ("text-decoration-color: red; caret-color: red; -webkit-text-stroke: 1px red; -webkit-text-stroke-width: 1px", "DRAWS;DRAWS;DRAWS;DRAWS;",
            "DRAWS;DRAWS;DRAWS;DRAWS;"),
        ("border-inline-start-width: 0; border-block: 0; border-top: 1px", "border-inline-start-width:0;border-block:0;PAINTS;", "PAINTS;"),
        ("border: calc(0px) none; border-width: initial", "border:calc(0px) none;PAINTS;", "PAINTS;"),
        ("box-shadow: none; text-shadow: 0 0 #0000, 0 1px 2px rgb(0 0 0 / 0)",
            "box-shadow:none;text-shadow:0 0 #0000, 0 1px 2px rgb(0 0 0 / 0);", ""),
        ("box-shadow: 0 0 #0000, 0 0 red; text-shadow: 0 0 1px; box-shadow: var(--a)", "PAINTS;PAINTS;PAINTS;", "PAINTS;PAINTS;PAINTS;"),
        ("text-decoration: none; text-decoration: underline; text-decoration: inherit", "text-decoration:none;PAINTS;PAINTS;", "PAINTS;PAINTS;"),
        ("background-image: none; filter: none; -webkit-backdrop-filter: none; animation: none; transition: none",
            "background-image:none;filter:none;-webkit-backdrop-filter:none;animation:none;transition:none;", ""),
        ("background-image: url(a.png); border-image: url(a.png) 1", "PAINTS;PAINTS;", "PAINTS;PAINTS;"),
        ("filter: blur(1px); -webkit-animation: in 1s; animation-duration: 0s; animation: revert-layer", "DRAWS;DRAWS;DRAWS;DRAWS;",
            "DRAWS;DRAWS;DRAWS;DRAWS;"),
        ("transition: all 1s; transition-property: opacity; transition-duration: 1s", "SHOWN;SHOWN;SHOWN;", "SHOWN;SHOWN;SHOWN;"),
        ("all: unset; mask: none; -webkit-text-fill-color: red; no-such-property: none", "DRAWS;DRAWS;DRAWS;DRAWS;", "DRAWS;DRAWS;DRAWS;DRAWS;"),
        ("text-overflow: ellipsis; -webkit-line-clamp: 2; line-clamp: var(--a); text-overflow: clip; line-clamp: none", "CUT;CUT;CUT;", "CUT;CUT;CUT;"),
        ("width: 9px; FONT-SIZE: 0; transform: none; color-scheme: light dark; --a: 1; border-color: red", "", ""),
    ] {
        assert_eq!(body_of(&format!(".a {{ {body} }}"), ".a{", "}"), alone, "{body}");
        assert_eq!(body_of(&format!("@media (hover) {{ .a {{ {body} }} }}"), "@media all{.a{", "}}"), conditional, "{body}");
    }
}

#[test]
fn a_property_that_nobody_knows_may_draw() {
    let known = crate::supported_properties();
    let known: BTreeSet<&str> = known.iter().copied().chain(crate::IGNORED_HINTS.iter().copied())
        .map(|name| ["-webkit-", "-moz-"].iter().find_map(|prefix| name.strip_prefix(prefix)).unwrap_or(name)).collect();
    for (i, name) in NOTHING.iter().enumerate() {
        assert!(known.contains(name), "the engine has no {name}");
        assert!(!NOTHING[..i].contains(name), "{name} is here twice");
    }
    // No name is a pattern: a new property beside these is not among them.
    for name in known.iter().map(|name| format!("{name}-new")).chain(["new".to_owned()]) {
        for value in ["none", "0", "transparent", "1"] {
            assert_eq!(says(&name, value), Says::Maybe(Doubts::DRAWS), "{name}: {value}");
        }
    }
}

#[test]
fn a_color_is_certain_only_when_every_device_has_the_same() {
    for color in ["#fff", "#ffffff80", "red", "rebeccapurple", "rgb(1, 2, 3)", "rgba(1 2 3 / 50%)", "hsl(120deg 50% 50%)"] {
        assert!(color_alpha(color).is_some_and(|alpha| alpha > 0.0), "{color}");
    }
    for color in ["transparent", "#0000", "rgba(0,0,0,0)", "hsl(0 0% 0% / 0%)"] {
        assert_eq!(color_alpha(color), Some(0.0), "{color}");
    }
    for color in ["", "#ff", "currentcolor", "inherit", "canvas", "window", "field", "canvastext", "highlight", "graytext", "accentcolor",
        "-apple-system-blue", "light-dark(red, red)", "color-mix(in srgb, red, red)", "rgb(from red r g b)", "rgb(calc(1) 2 3)",
        "rgb(var(--a))", "env(a)", "color(srgb 1 0 0)", "rgb(none 0 0)"]
    {
        assert_eq!(color_alpha(color), None, "{color}");
    }
}

#[test]
fn what_the_device_answers_is_a_condition() {
    for on in ["@media (min-width: 9px)", "@media screen and (hover)", "@media not print", "@container (width > 9px)", "@container a (width > 9px)",
        "@supports (display: grid)", "@supports not (display: grid)", "@supports (-bake-native: true) and (color: red)", "@starting-style", "@scope (.b)", "@no-such-rule x"]
    {
        assert_eq!(body_of(&format!("{on} {{ .a {{ opacity: 1; opacity: 0 }} }}"), "@media all{.a{", "}}"), "OPAQUE;", "{on}");
        assert_eq!(body_of(&format!("@layer x {{ .a {{ {on} {{ opacity: 1 }} }} }}"), "@layer x{.a{@media all{", "}}}"), "OPAQUE;", "{on}");
    }
    for on in ["@media print", "@media screen", "@media all", "@layer x", "@supports not (-bake-native: true)"] {
        assert_eq!(body_of(&format!("{on} {{ .a {{ opacity: 1 }} }}"), &format!("{on}{{.a{{"), "}}"), "opacity:1;");
    }
    assert_eq!(possible(".a:dir(rtl) { opacity: 1; opacity: 0 } :lang(ar) .a { opacity: 1 }").0,
        ".a:not(#--bake-nothing){OPAQUE;}:not(#--bake-nothing) .a{OPAQUE;}");
    for (selector, any) in [
        (".a:not(:dir(rtl))", ".a*"), (".a:hover", ".a*"), (".a:ACTIVE::before", ".a*::before"), (".g:hover .a", ".g* .a"), (":focus-visible", "*"),
        (".a:is(:focus, .b:checked)", ".a:is(*, .b*)"), (".a:where(:not(.c):disabled)", ".a:where(:not(.c)*)"), (".a:nth-child(2 of :hover)", ".a*"),
        (".a:no-such-state", ".a*"), (".hover\\:a:hover", ".hover\\:a*"), (".a:has(> :checked)", ".a:has(> *)"), ("[a=':x']:enabled", "[a=':x']*"),
        (".a::first-letter", ".a*"), (".a:first-line", ".a*"), (".a:empty", ".a*"), (".a:not(.b, :empty)", ".a*"), (".a::no-such", ".a*"),
    ] {
        let css = possible(&format!("{selector} {{ opacity: 0; opacity: 1 }}")).0;
        assert_eq!(css, format!("{}{{OPAQUE;}}", any.replace("*", ":not(#--bake-nothing)")), "{selector}");
    }
    for selector in [".a:first-child", ".a:nth-child(2n + 1)", ".a:not(.b, .c)", ".a::before", ".a::selection", ".a::-webkit-no-such", ".a:before", ":root .a", "[a=':hover']", ".hover\\:a",
        ".a:is(.b, :last-child)", ".a::placeholder"]
    {
        assert_eq!(possible(&format!("{selector} {{ opacity: 1 }}")).0, format!("{selector}{{opacity:1;}}"));
    }
    assert!(possible("@import url(a.css);").1.doubts.draws && !possible("@layer a, b;").1.doubts.draws);
    assert_eq!(possible("@keyframes in { to { opacity: 1 } } @font-face { src: url(a) } @property --a { inherits: false }").0, "");
    assert_eq!(possible(".a { /* } */ opacity: 0; /* x */ } ").0, ".a{opacity:0;}");
    assert_eq!(possible(".a { color: red; &:hover { opacity: 1 } opacity: 0 }").0, ".a{color:red;&:not(#--bake-nothing){OPAQUE;}opacity:0;}");
}

/// Something in the sheet makes every other rule uncertain.
#[test]
fn a_sheet_that_is_not_certain_proves_nothing() {
    let proves = |css: &str| !possible(css).1.doubts.draws;
    for css in ["@layer a, b; @media (hover) { @layer a { } @layer b.c; }", "@media print { @layer a { } }", "@media (hover) { .a { @layer b { top: 0 } } }",
        "@layer a { @supports (color: red) { @layer b; } }", "@layer a.b; @media (hover) { @layer a.c; }", "@layer \\61 { }", "@layer a b { }", "@LAYER a; @media (hover) { @Layer b { } }"]
    {
        assert!(!proves(css), "{css}");
    }
    for css in ["@layer a, b; @media (hover) { @layer a { } @layer b; }", "@layer a { @media (hover) { .a { top: 0 } } }", "@media all { @layer a { } } @media (hover) { @layer a; }",
        "@layer a { @layer b { } } @media (hover) { @layer a.b { } @layer a { @layer b; } }", "@layer { .a { top: 0 } } @layer { }", "@layer a.b; @media (hover) { @layer a; }"]
    {
        assert!(proves(css), "{css}");
    }
    // A rule that the engine cannot read: its marks would reach no element.
    for selector in [".a:\\68over", ".a:is(.b, :h\\6fver)", ".b { .a::\\61 fter", ".a, 1b"] {
        let rule = |body: &str| format!("{selector} {{ {body} }}{}", " }".repeat(selector.matches('{').count()));
        assert!(!proves(&rule("opacity: 1")) && proves(&rule("opacity: 0; top: 0")), "{selector}");
    }
    assert!(proves(".a::-moz-selection { background: red }"));
}

#[test]
fn a_variable_counts_as_its_only_value() {
    let used = |css: &str| {
        let css = possible(&format!("{css} .a {{ background-color: var( --Bg ) }}")).0;
        css[css.rfind(".a{").unwrap()..].to_owned()
    };
    for css in [":root { --Bg: #fff }", "@layer t { :root, :host { --Bg: #fff } }", "html { --Bg: #fff !important; --bg: url(a.png) }"] {
        assert_eq!(used(css), ".a{background-color:#fff;}", "{css}");
    }
    for css in ["", ":root { --Bg: url(a.png) }", ":root { --Bg: canvas }", ".b { --Bg: #fff }", ":host { --Bg: #fff }", ":root { --Bg: #fff } .dark { --Bg: #000 }",
        "@media (hover) { :root { --Bg: #fff } }", ":root { --Bg: #fff } @media (hover) { .b { --Bg: #fff } }", ":root, .b { --Bg: #fff }",
        ":root { --Bg: #fff } @property --Bg { syntax: '*' }", ":root { --Bg: #fff } @PROPERTY --Bg { syntax: '*' }", ":root { --Bg: #fff } .b { --\\42g: #000 }",
        "@media print { :root { --Bg: #fff } }", ".b { :root { --Bg: #fff } }", "@supports (-bake-native: true) { :root { --Bg: #fff } }",
        ":root { --Bg: var(--c); --c: #fff }"]
    {
        assert_eq!(used(css), ".a{PAINTS;}", "{css}");
    }
    // The value of a variable can have another one, which can be anything.
    for name in ["border", "border-width", "border-style", "outline", "opacity", "display", "visibility", "content", "background", "box-shadow",
        "text-decoration", "filter", "animation", "transition", "transition-duration"]
    {
        let used = |variable: &str| possible(&format!("{variable} .a {{ {name}: var(--b) }}")).0.rsplit_once(".a{").unwrap().1.to_owned();
        for value in ["var(--c)", "0 var(--c)", "none var(--c)", "0s var(--c)"] {
            assert_eq!(used(&format!(":root {{ --b: {value} }}")), used(""), "{name}: {value}");
        }
    }
    assert_eq!(possible(":root { --c: #0000 } .a { color: var(--c, red); color: var(--c) }").0, ":root{--c:#0000;}.a{color:#000;color:#0000;}");
    assert_eq!(possible(":root { --o: 0; --d: none; --n: 1 } .a { opacity: var(--o); display: var(--d); visibility: var(--n) } @media (hover) { .a { opacity: var(--n) } }").0,
        ":root{--o:0;--d:none;--n:1;}.a{opacity:0;display:none;VISIBLE;}@media all{.a{OPAQUE;}}");
}

#[test]
fn the_page_has_doubts_of_its_own() {
    let page = |css: &str| possible(css).1;
    for body in ["background: rgb(0 0 0 / 0)", "background: none", "background-color: #000"] {
        assert_eq!(page(&format!("@media (hover) {{ body {{ {body} }} }}")), PageDoubts { background: true, ..Default::default() }, "{body}");
    }
    for css in ["body { background: #fff }", "html { background: #fff } body { background: #000 }", "@media (hover) { .a { background: #fff } }",
        "html { border: 0 solid; font: 1rem a; color: #111 } *, ::before { border: 0 solid }", ":focus-visible { outline: 2px solid }"]
    {
        assert_eq!(page(css), PageDoubts::default(), "{css}");
    }
    // Still one box: the other selectors of the list are elements, and `:root` is `html`.
    for css in ["body { background: #fff } @media (hover) { .a, body, .b { background: #000 } }",
        ":root { background: #fff } @media (hover) { html { background: #000 } }"]
    {
        assert_eq!(page(css), PageDoubts { background: true, ..Default::default() }, "{css}");
    }
    assert!(page("body { background: #fff } @media (hover) { body, #root { background: #000 } }").doubts.draws);
    // A mark on the page would go to every element.
    let (css, doubts) = possible("body { background-color: var(--bg); transition: all 1s } @media (hover) { html { color: red } }");
    assert_eq!(css, "body{}@media all{html{}}");
    assert_eq!(doubts, PageDoubts { background: true, doubts: Doubts::SHOWN.or(Doubts::COLORED) });
    for css in ["body { border: 1px solid }", "* { outline: 1px solid }", "body { background: var(--may-be-a-picture) }", ":root { filter: blur(1px) }",
        "html { background: #fff } @media (hover) { body { background: #fff } }", "html, body { background-color: var(--a) }"]
    {
        let Doubts { draws, paints, .. } = page(css).doubts;
        assert!(draws || paints, "{css}");
    }
    for (selector, is_page) in [("*", true), (":root", true), ("html.dark", true), (".a, .b > body", true), (":not(.a)", true), ("&", false),
        (".a", false), ("body .a", false), (":where(.a)", false), ("button:active", false), (":hover", true), ("body:active", true), (":checked", false), ("#a", false), ("::placeholder", false),
        ("#root", true), ("div", true), ("div.a", false), (".a > div", true), ("&, .a", false), (":root[data-theme]", true), (":where(html, .a)", true), (":is(.a > *, .b)", true), ("h\\74ml", true), ("[lang]", false),
        (".a :not(.b body)", true), (".a:not(.b body)", false), ("textarea:where(:not(.a))", false), (":where(input[type='a > body']:not(.b))", false),
        (":where([hidden]:not(.a, body))", false), (".a:is(.dark *)", false), ("*:where(.a, .b) > svg", false), ("[a=\"] body\"]", false)]
    {
        assert_eq!(page(&format!("{selector} {{ @media (hover) {{ background: none }} }}")).background, is_page, "{selector}");
        assert_eq!(page(&format!("@media (hover) {{ {selector} {{ background: none }} }}")).background, is_page, "{selector}");
    }
    assert!(page("body { & { @media (hover) { background: none } } }").background);
    // `#root` has a size of its own.
    for (selector, fills) in [("html", true), ("body", true), ("#root", false), ("div", false), ("*", false), ("#root, body", false)] {
        assert_eq!(page(&format!("@media (hover) {{ {selector} {{ background: red }} }}")).doubts.draws, !fills, "{selector}");
    }
    // The element in the list keeps its mark.
    assert_eq!(possible("body { &, .a { @media (hover) { opacity: 1 } } }").0, "body{&, .a{@media all{OPAQUE;}}}");
    assert_eq!(possible("body { & { @media (hover) { opacity: 1 } } }").0, "body{&{@media all{}}}");
    assert!(!page(".a { &:is(.dark *) { background: #000 } @media (hover) { &:first-child { background: none } } }").background);
    // What looks like the page inside `:not()` is another element, so it keeps its mark.
    assert_eq!(possible(".a:not(.b body) { opacity: var(--o) }").0, ".a:not(.b body){OPAQUE;}");
    // The sheet that every app has, and the reset of Tailwind.
    assert_eq!(page(include_str!("../../../../../packages/core/src/controls.css")), PageDoubts::default());
    assert_eq!(page("*, ::before, ::after, ::backdrop { box-sizing: border-box; margin: 0; border: 0 solid } html, :host { line-height: 1.5;
        -webkit-text-size-adjust: 100%; tab-size: 4; font-family: a; -webkit-tap-highlight-color: transparent } img, video { vertical-align: middle }
        [hidden]:where(:not([hidden='until-found'])) { display: none !important }"), PageDoubts::default());
}

#[test]
fn a_style_attribute_has_the_same_answers() {
    let values = possible_styles(":root { --zero: 0; --red: red } .b { --other: 0 }").values;
    for (style, doubts) in [
        ("opacity: var(--zero); color: var(--red)", Doubts::default()),
        ("opacity: var(--other)", Doubts::OPAQUE),
        ("opacity: var(--zero, 1)", Doubts::OPAQUE),
        ("", Doubts::default()),
        ("opacity: 0; display: none; color: red; background: #fff; width: 100vw", Doubts::default()),
        ("outline: 1px solid; opacity: var(/**/--v)", Doubts::PAINTS.or(Doubts::OPAQUE)),
        ("color: var(--a)", Doubts::COLORED),
        ("color: red !important; opacity: 0 !important", Doubts::COLORED),
        ("--a: 1", Doubts::DRAWS),
        ("/* opacity: 1", Doubts::default()),
        ("zoom: 1", Doubts::DRAWS),
    ] {
        assert_eq!(inline_doubts(style, &values), doubts, "{style}");
    }
}
