//! `matchMedia` from the environment of the document to JavaScript (packages/core/src/media-query.js).
use bake_core::doc::Doc;
use bake_host::MockHostConfig;
use bake_jsi::BakeRuntime;

struct Page {
    rt: BakeRuntime,
    doc: Box<Doc<MockHostConfig>>,
}

impl Page {
    fn new() -> Self {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let rt = unsafe { BakeRuntime::new(&mut *doc, &Default::default(), 320., 480., 1.) };
        let page = Page { rt, doc };
        page.eval(
            "var b = __bn, dark = '(prefers-color-scheme: dark)', calls = [];
             globalThis.__bnHostEvent = (name) => calls.push(name + ' ' + b.mediaMatches(dark));
             globalThis.__bnDispatch = (key, type) => calls.push(type);
             function heard(expected) {
                 var got = calls.splice(0).join();
                 if (got !== expected) throw Error('heard ' + got + ', not ' + expected);
             }
             b.commit();",
        );
        page
    }

    fn eval(&self, source: &str) {
        self.rt.eval_bundle(source.as_bytes(), "media.js").unwrap();
    }

    /// A host after a change of its environment: it commits, and reports when the core has something to give.
    fn set_dark(&mut self, dark: bool) {
        unsafe {
            self.doc.set_environment(dark, 1., false, "en");
            self.doc.commit(320., 480.);
        }
        if self.doc.take_layout_report() {
            self.rt.dispatch_layout();
        }
    }
}

#[test]
fn the_engine_writes_and_answers_a_query() {
    let mut page = Page::new();
    let ask = |page: &Page, dark: bool| {
        page.eval(&format!(
            "if (b.mediaText('( PREFERS-color-scheme:DARK )') !== dark) throw Error(b.mediaText(dark));
             if (b.mediaText('') !== '' || !b.mediaMatches('')) throw Error('the empty query');
             if (b.mediaText('(min-width:' + ' '.repeat(600) + '1px)') !== '(min-width: 1px)') throw Error('a long query');
             if (b.mediaMatches(dark) !== {dark}) throw Error('dark is not {dark}');"
        ));
    };
    ask(&page, false);
    page.set_dark(true);
    ask(&page, true);
}

#[test]
fn a_change_reaches_javascript_once_and_only_while_it_listens() {
    let mut page = Page::new();
    page.set_dark(true);
    page.eval("heard(''); b.watchMedia(true);");
    page.set_dark(true);
    page.eval("heard('');");

    page.set_dark(false);
    page.eval("heard('__bakeMedia false,layout');");
    page.set_dark(true);
    // The commit of a listener does not take the news from the next report.
    page.eval("heard('__bakeMedia true,layout'); b.commit(); b.watchMedia(false);");

    page.set_dark(false);
    page.eval("heard('');");
}

#[test]
fn a_commit_of_javascript_leaves_the_news_for_the_host() {
    let mut page = Page::new();
    page.eval("b.watchMedia(true);");
    unsafe { page.doc.set_environment(true, 1., false, "en") };
    page.eval("b.commit(); heard('');");
    page.set_dark(true);
    page.eval("heard('__bakeMedia true,layout');");
}
