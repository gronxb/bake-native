//! How often a paragraph of many words asks its host for them (#1498). A law on the number of questions: the lines were right
//! before too, with 120 questions for a paragraph of 120 Arabic words. Run with `--nocapture` for the table.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;
use std::ptr::null_mut;
use support::mock_doc;

const ARABIC: [&str; 2] = [
    "بببب نممتة مللحات لككر كققصة قففعات فععق عططلة طصصنات صسست سررحة رددرات دححص حججعة جتتقات تببل بنممة نللبات مككج لققدة كففسات قععط فططفة عصصكات طسسم صرربة سددجات رححد دججسة حتتطات جببف تنمقة بمللات نككن مققتة لففحات كععر قططصة فصصعات عسسق طررلة صددنات سححت رججحة دتترات حببص جنمطة تملفات بلكك نققمة مففبات لععج كططدة قصصسات فسسط عررفة طددكات صححم سججبة رتتجات دببد حنمرة جملصات تلكع بكققة نففلات مععن لططتة كصصحات قسسر فررصة عددعات طححق صججلة ستتنات رببت دنمجة حملدات جلكس تكقطة بقففات نععك مططمة لصصبات كسسج قرردة فددسات عححط طججفة صتتكات سببم رنمنة دملتات حلكح جكقرة تقفصات بفعع نططقة مصصلات لسسن كررتة قددحات فححر عججصة طتتعات صببق سنمكة رملمات دلكب حكقجة جقفدات تفعس بعططة نصصفات مسسك لررمة كددبات قححج فججدة عتتسات",
    "طببط صنمعة سملقات رلكل دكقنة حقفتات جفعح تعطرة بطصصات نسسع مررقة لددلات كححن قججتة فتتحات عببر طنمسة صملطات سلكف ركقكة دقفمات حفعب جعطجة تطصدات بصسس نررطة مددفات لححك كججمة قتتبات فببج عنمحة طملرات صلكص سكقعة رقفقات دفعل حعطنة جطصتات تصسح بسررة نددصات مححع لججقة كتتلات قببن فنمبة عملجات طلكد صكقسة سقفطات رفعف دعطكة حطصمات جصسب تسرجة برددات نححس مججطة لتتفات كببك قنملة فملنات علكت طكقحة صقفرات سفعص رعطعة دطصقات حصسل جسرنة تردتات بدحح نججرة متتصات لببع كنمفة قملكات فلكم عكقبة طقفجات صفعد سعطسة رطصطات دصسف حسركة جردمات تدحب بحججة نتتدات مببس لنمصة كملعات قلكق فكقلة عقفنات طفعت صعطحة سطصرات رصسص دسرعة حردقات جدحل تحجنة بجتتات نببح منمدة لملسات كلكط قكقفة فقفكات عفعم طعطبة صطصجات سصسد رسرسة دردطات حدحف جحجكة تجتمات",
];
const KOREAN: [&str; 2] = [
    "가가가 노초아는 두고노에서 하사초 구누두는 타오사에서 포파고 차마조는 코호누에서 아보바 조카하는 바다오에서 소토구 라로마는 모자파에서 나가소 도초호는 루고라에서 고사타 누누모는 파오포에서 호파다 카마카는 토호로에서 자보토 초카나는 사다차에서 오토도 마로코는 보자가에서 다가자 로초노는 가노초에서 노사루 두누사는 하오고에서 구파조 타마두는 포호바에서 차보하 코카오는 아다누에서 조토마 바로파는 소자소에서 라가구 모초라는 나노타에서 도사보 루누포는 고오다에서 누파카 파마모는 호호토에서 카보나 토카차는 자다로에서 초토코 사로가는 오자자에서 마가도 보초초는 다노루에서 로사아 가두고는 노오조에서 두파두 하마사는 구호하에서 타보오 포카누는 차다바에서 코토파 아로소는 조자구에서 바가마 소초타는 라노보에서 모사호 나두다는 도오카에서 루파모 고마포는 누호나에서 파보차 호카로는 카다토에서 토토가 자로자는 초자도에서 사가코 오초루는 마노아에서 보사노 다두조는 로오두에서 가하사 노마고는 두호오에서 하보누 구카바는 타다하에서 포토소 차로구는 코자마에서 아가파 조초보는 바노호에서 소사라 라두카는 모오모에서 나하포 도마다는 루호차에서 고보로 누카토는 파다나에서 호토자 카로도는 토자코에서",
    "자가가 초초아는 사노노에서 오사초 마두두는 보오사에서 다하고 로마조는 가구누에서 노보바 두카하는 하다오에서 구토구 타로마는 포자파에서 차가소 코초호는 아노라에서 조사타 바두모는 소오포에서 라하다 모마카는 나구로에서 도보토 루카나는 고다차에서 누토도 파로코는 호자가에서 카가자 토초노는 자노초에서 초사루 사두사는 오오고에서 마하조 보마두는 다구바에서 로보하 가타오는 노다누에서 두토마 하로파는 구자소에서 타가구 포초라는 차노타에서 코사보 아두포는 조오다에서 바하카 소마모는 라구토에서 모보나 나타차는 도다로에서 루토코 고로가는 누자자에서 파가도 호초초는 카노루에서 토사아 자두고는 초오조에서 사하두 오마사는 마구하에서 보보오 다타누는 로다바에서 가포파 노로소는 두자구에서 하가마 구초타는 타노보에서 포사호 차두다는 코오카에서 아하모 조마포는 바구나에서 소보차 라타로는 모다토에서 나포가 도로자는 루자도에서 고가코 누초루는 파노아에서 호사노 카두조는 토오두에서 자하사 초마고는 사구오에서 오보누 마타바는 보다하에서 다포소 로로구는 가차마에서 노가파 두초보는 하노호에서 구사라 타두카는 포오모에서 차하포 코마다는 아구차에서 조보로 바타토는 소다나에서 라포자 모로도는 나차코에서",
];
const WRAPPED: [&str; 2] = [
    "babababa zesezeban zanezebens vekezeda",
    "nedezama nazevemen mesevenans manevene kekevepan",
];

thread_local! {
    static ASKED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// A Hangul syllable is 1 em wide, each other character 0.6 em. So no word is wider than its box. Several lines are as wide as
/// the widest one.
unsafe extern "C" fn measure(
    _: *mut c_void, text: *const u8, len: usize, size: f32, _: u16, _: u8, max_w: f32, w: *mut f32, h: *mut f32,
) {
    let text = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap();
    ASKED.with_borrow_mut(|asked| asked.push(text.to_owned()));
    let line = |line: &str| line.chars().map(|c| if ('가'..='힣').contains(&c) { 1. } else { 0.6 }).sum::<f32>() * size;
    let whole = text.split('\n').map(line).fold(0., f32::max);
    *w = whole.min(max_w);
    *h = 20. * if max_w.is_finite() { (whole / max_w).ceil().max(1.) } else { 1. };
}

/// The questions for the words of each text of a page: (for one word alone, for several at once).
unsafe fn asks(name: &str, texts: &[&str], style: &str) -> Vec<(usize, usize)> {
    let mut doc = mock_doc();
    doc.hooks_mut().measure_text = Some(measure);
    doc.load_stylesheet("html, body, #root { height: 100%; margin: 0 }");
    let mut found = Vec::new();
    for text in texts {
        ASKED.with_borrow_mut(Vec::clear);
        let row = doc.create_node(Tag::View);
        doc.set_attr(row, "style", Some("padding: 4px 12px; box-sizing: border-box"));
        let node = doc.create_node(Tag::Text);
        doc.set_attr(node, "style", Some(&format!("width: 280px; font-size: 15px; line-height: 20px; {style}")));
        doc.set_text(node, text);
        doc.insert_node(row, node, null_mut());
        doc.insert_node(doc.root, row, null_mut());
        doc.commit(390., 844.);
        let words: HashSet<&str> = text.split(' ').collect();
        let count = ASKED.with_borrow(|asked| {
            let alone = asked.iter().filter(|text| words.contains(text.as_str())).count();
            println!("ASKS {name}: {} words, {} questions, {alone} for a word alone", words.len(), asked.len());
            (alone, asked.iter().filter(|text| text.contains('\n')).count())
        });
        found.push(count);
    }
    found
}

/// `count` different Arabic words of five letters.
fn arabic(count: usize) -> String {
    let letters: Vec<char> = "بتجحدرسصطعفقكلمن".chars().collect();
    let word = |n: usize| (0..4).map(|at| letters[(n >> (4 * at)) % 16]).chain(['ا']).collect::<String>();
    (0..count).map(word).collect::<Vec<_>>().join(" ")
}

#[test]
fn a_paragraph_whose_words_fit_asks_once_for_all_that_have_no_bound() {
    unsafe {
        assert_eq!(asks("arabic", &ARABIC, ""), [(0, 1); 2]);
        for count in [9, 20, 120, 300] {
            assert_eq!(asks("arabic", &[&arabic(count)], ""), [(0, 1)], "{count} words");
        }
        let mixed = format!("{} {} {}", KOREAN[0], arabic(30), WRAPPED[0]);
        assert_eq!(asks("mixed", &[&mixed], ""), [(0, 1)]);
    }
}

#[test]
fn few_words_and_words_with_letter_spacing_are_asked_for_alone() {
    unsafe {
        assert_eq!(asks("8 arabic", &[&arabic(8)], ""), [(8, 0)]);
        assert_eq!(asks("spaced", &[&arabic(120)], "letter-spacing: 1px"), [(120, 0)]);
    }
}

#[test]
fn words_with_a_bound_ask_nothing() {
    unsafe {
        assert_eq!(asks("korean", &KOREAN, ""), [(0, 0); 2]);
        assert_eq!(asks("wrapped", &WRAPPED, ""), [(0, 0); 2]);
    }
}
