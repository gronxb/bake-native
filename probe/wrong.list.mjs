// One wrong change each: name, file in bake-core/src/doc, text, other text, which occurrence (from 1).
const S = 'stylesheets.rs', C = 'commit.rs', A = 'animation.rs', HA = 'host_apply.rs', HC = 'host_content.rs', L = 'layout_pass.rs', Q = 'layout_queries.rs', R = 'restyle.rs', T = 'text_breaks.rs';
const DF = '../css_bridge/diff.rs', N = '../node.rs', M = 'text_measure.rs', TW = 'layout_queries/text_widths.rs', E = '../css_bridge/element.rs', P = 'inline_text/placement.rs';
export default [
  ['every sheet sends', S, 'self.mark_all_dirty(Texts::Compare);', 'self.mark_all_dirty(Texts::Send);', 1], ['safe area sends', S, 'self.mark_all_dirty(Texts::Compare);', 'self.mark_all_dirty(Texts::Send);', 2],
  ['box not followed', R, 'if is_text_run(&*node) {\n                self.follow_box(node);', 'if false {\n                self.follow_box(node);'],
  ['box: family not compared', R, 'let other_family = old.families.as_ref() != families;', 'let other_family = false;'],
  ['box: family is always another', R, 'let other_family = old.families.as_ref() != families;', 'let other_family = true;'],
  ['box: synthesis not compared', R, 'if other_family || old.synthesis != synthesis {', 'if other_family {'],
  ['box: ends not compared', R, 'let other_ends = (*run).parent.as_ref().is_some_and(|parent| has_other_ends(run, parent.computed.display));', 'let other_ends = false;'],
  ['box: font not remembered', R, '(*run).run_font = RunFont { families: families.cloned(), synthesis };', ''],
  ['box: old synthesis remembered', R, 'RunFont { families: families.cloned(), synthesis };', 'RunFont { families: families.cloned(), synthesis: old.synthesis };'],
  ['box: no early return', R, '} else if !other_ends {\n            return;\n        }', '}'],
  ['box: no text mark', R, '(*run).dirty |= DIRTY_TEXT;\n        if other_family', 'if other_family'],
  
  ['box: no mark for the layout', R, 'self.layout.mark_dirty((*run).layout_id);', ''],
  ['box: layout still valid', R, 'self.layout.mark_dirty((*run).layout_id);\n            self.layout_state.invalidate();', 'self.layout.mark_dirty((*run).layout_id);'],
  
  
  
  
  
  ['field: family does not count', R, 'paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family)\n                {', 'paint::text_metrics_differ(&old_computed, &new_computed, false)\n                {'],
  ['environment compares', S, 'self.mark_all_dirty(Texts::Send);', 'self.mark_all_dirty(Texts::Compare);'],
  ['pixel ratio of the host compares', C, 'Texts::Send', 'Texts::Compare'], ['window sends', C, 'Texts::Compare', 'Texts::Send'],
  ['hidden changed text is forgotten', HA, '(*node).applied.text_applied &= dirty & DIRTY_TEXT == 0;', ''], ['each hidden text is sent again', HA, '(*node).applied.text_applied &= dirty & DIRTY_TEXT == 0;', '(*node).applied.text_applied = false;'],
  ['text_is_item never set', HC, '(*node).applied.text_is_item = (*node).parent.as_ref().is_some_and(|parent| restyle::has_items(parent.computed.display));', ''],
  ['text_applied never set', HC, '(*node).applied.text_applied = true;', ''], ['text_meta never kept', HC, '(*node).applied.text_meta = Some(meta);', '', 1],
  ['balanced lines not sent', HC, '} else if let Some(lines) = (*node).balanced_text.as_deref() {', '} else if let Some(lines) = (*node).balanced_text.as_deref().filter(|_| false) {'],
  ['only text-transform is applied', HC, 'text_breaks::format_host_display_text(&*node, raw, meta.text_transform)', 'apply_text_transform(raw, meta.text_transform)'],
  ['snapped frame not used', HC, 'let sent = meta.in_snapped_frame((*node).applied.snapped_insets);\n        let font', 'let sent = meta;\n        let font'],
  ['call not counted', HC, '            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        1', '            self.host.apply_text(view, &text, font, sent, unbroken);\n        }\n        0'],
  ['transition: one line is forgotten', A, 'let unbroken = (*node).applied.unbroken;', 'let unbroken = false;'],
  ['paragraph always sends', L, 'if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT }', '{ let _ = other_text; DIRTY_TEXT | DIRTY_LAYOUT }'],
  ['paragraph never sends', L, 'if other_text { DIRTY_TEXT | DIRTY_LAYOUT } else { DIRTY_LAYOUT }', '{ let _ = other_text; DIRTY_LAYOUT }'],
  
  ['moved part not seen', L, 'const OTHER_TEXT: u16 = DIRTY_TEXT | DIRTY_CHILDREN;', 'const OTHER_TEXT: u16 = DIRTY_TEXT;'], ['changed part not seen', L, 'const OTHER_TEXT: u16 = DIRTY_TEXT | DIRTY_CHILDREN;', 'const OTHER_TEXT: u16 = DIRTY_CHILDREN;'],
  ['joined word not seen', L, '|| (*node).paragraph.as_ref().is_some_and(|p| p.joined_word_is_stale(node));', ';'],
  
  
  
  
  ['dialog window not used', Q, 'let window = if in_modal { self.overlays.modal_viewport() } else { None };', 'let window = if false { self.overlays.modal_viewport() } else { None };'],
  ['display of a part: no mark', R, 'parent.dirty |= DIRTY_TEXT;', ''], 
  ['display of a part: always', R, 'if new_computed.display != old_computed.display\n                && let Some(parent)', 'if let Some(parent)'],
  
  ['grid has no items', R, 'DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)', 'DISPLAY_FLEX | DISPLAY_INLINE_FLEX)'], ['inline flex has no items', R, 'DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)', 'DISPLAY_FLEX | DISPLAY_GRID)'],
  ['ends: hidden box too', R, '&& display != DISPLAY_NONE\n', ''], ['ends: same kind of box too', R, '&& (*run).applied.text_is_item != has_items(display)\n', ''],
  
  
  ['ends: no mark', R, 'if has_other_ends(c, (*node).computed.display) { DIRTY_LAYOUT | DIRTY_TEXT } else { DIRTY_LAYOUT }', 'DIRTY_LAYOUT'], ['ends: each text', R, 'if has_other_ends(c, (*node).computed.display) { DIRTY_LAYOUT | DIRTY_TEXT } else { DIRTY_LAYOUT }', 'DIRTY_LAYOUT | DIRTY_TEXT'],
  ['display text: cut ends come back', T, 'if stripped.len() != tabbed.len() {', 'if false {'], ['display text: no transform', T, 'Cow::Borrowed(_) => transformed,', 'Cow::Borrowed(_) => Cow::Borrowed(raw),'], ['display text: no tabs', T, 'Cow::Owned(tabbed) => Cow::Owned(tabbed),', 'Cow::Owned(_) => transformed,'],
  ['R1 no marks without a box family', DF, '(None, Some(_)) | (Some(_), None) => true,', '(None, Some(_)) | (Some(_), None) => false,'],
  ['R2 only own style gives the family', M, '.find_map(|n| n.css_computed.as_deref())\n        .map(|style| &style.font_family)', '.skip(1).find_map(|n| n.css_computed.as_deref())\n        .map(|style| &style.font_family)'],
  ['R3 other family, no new layout', R, 'if other_family {\n            // Nothing else', 'if false {\n            // Nothing else'],
  ['R4 layout for each followed box', R, 'if other_family {\n            // Nothing else', 'if true {\n            // Nothing else'],
  ['R5 a new paragraph is not seen', L, 'if changed || other_text || marks & DIRTY_LAYOUT != 0 {', 'if other_text || marks & DIRTY_LAYOUT != 0 {'],
  ['R6 a layout mark alone does nothing', L, 'if changed || other_text || marks & DIRTY_LAYOUT != 0 {', 'if changed || other_text {'],
  ['R7 hidden parts count', L, '.filter(|&&part| (*part).computed.display != DISPLAY_NONE);', '.filter(|_| true);'],
  ['R8 only the marks of the paragraph', L, 'shown.fold((*node).dirty, |marks, &part| marks | (*part).dirty)', 'shown.fold((*node).dirty, |marks, _| marks)'],
  ['R9 the texts around a container do not follow', Q, 'if around.is_null() || !(*around).kind.is_text_host() {', 'if true {'],
  ['R10 the new display of a part marks nothing', R, 'parent.dirty |= DIRTY_TEXT;\n            }\n            if (*node).kind == Tag::TextInput', 'let _ = parent;\n            }\n            if (*node).kind == Tag::TextInput'],
  ['R11 ends: each text with other items', R, '&& (*run).text.as_deref().is_some_and(|text| trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len())', ''],
  ['R12 ends: hidden box too', R, '&& display != DISPLAY_NONE\n        && (*run)', '&& (*run)'],
  ['R13 items keep their display', R, 'if says_display && !is_text_run(&*c) {', 'if false {'],
  ['R14 the mark below a hidden box stays', HA, '(*node).dirty &= !DIRTY_SUBTREE;', ''],
  ['R15 a cursor sends the text', R, 'InheritedStyle { cursor: old_inherited.cursor, ..new_computed.inherited } != old_inherited;', 'true;'],
  ['R16 widths stay for a late font', S, 'self.text_widths = Default::default();\n        self.fonts', 'self.fonts'],
  ['R17 a sheet forgets the widths', S, 'self.text_widths = widths;', 'let _ = widths;'],
  ['R18 widths are never dropped', TW, 'kept.len() > 2 * self.asked', 'false && kept.len() > 2 * self.asked'],
  ['R19 widths are dropped each pass', TW, 'kept.len() > 2 * self.asked', 'kept.len() > 0 * self.asked'],
  ['R20 asked is never reset', TW, 'self.asked = 0;', ''],
  ['R21 key without the spacing', TW, 'f32::INFINITY, i.letter_spacing, 0., dpr)', 'f32::INFINITY, 0., 0., dpr)'],
  ['R22 key without the families', TW, '.with_style(0, i.word_break, numeric, node_font_families(n))', '.with_style(0, i.word_break, numeric, &[])'],
  ['R23 key without the digits', TW, '.with_style(0, i.word_break, numeric, node_font_families(n))', '.with_style(0, i.word_break, 0 * numeric, node_font_families(n))'],
  ['R24 a container change does not reach the children', DF, '|| self.other_inherited || self.container', '|| self.other_inherited'],
  ['R25 a name change is not seen', DF, 'of(prev) != of(next) || (of(next) != Normal && names(prev) != names(next))', '{ let _ = names; of(prev) != of(next) }'],
  ['R26 a question about heights asks the nearest', E, 'if name_ok && (!asks_height || ct == bake_css::CssContainerType::Size) {', 'if name_ok {'],
  ['R27 parts of a line keep what they sent', P, '(*child).applied.text_applied = false;', ''],
  ['R28 no widths are forgotten without rules', Q, 'self.text_widths = TextWidths::default();', ''],
];
