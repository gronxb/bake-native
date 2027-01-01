use super::*;

/// What happens to the texts of a page that restyles as a whole.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Texts {
    /// The host gets each of them again. It can draw the same text in another way now, as at another pixel ratio.
    Send,
    /// The restyle finds those that changed for the host.
    Compare,
}

impl DocCore {
    pub(super) fn clear_measurements(&mut self) {
        self.text_cache.invalidate_all();
        self.fonts.borrow_mut().clear();
        self.kerning.clear();
    }

    /// Notify the document after a font loads or the host changes its default family.
    ///
    /// # Safety
    /// Call on the document thread between commits with a live tree.
    pub unsafe fn invalidate_font_metrics(&mut self) {
        self.clear_measurements();
        self.forget_signs();
        self.layout_state.invalidate();
        let mut stack = vec![self.root];
        while let Some(node) = stack.pop() {
            if let Some(p) = (*node).paragraph.as_mut() {
                let plain = p.plain;
                **p = Default::default();
                p.plain = plain;
            }
            let n = &*node;
            stack.extend(n.children.iter().copied());
            if n.is_root || n.kind.is_text_host() || n.text.is_some() || n.control.is_some() {
                // Taffy also caches intrinsic sizes independently of the host LRU.
                self.layout.mark_dirty(n.layout_id);
                mark_dirty(node, DIRTY_LAYOUT | DIRTY_TEXT);
                // A text field and a spinner get their text style only when it is another one, so the same one goes again.
                (*node).applied.text_meta = None;
            }
            // A field is sent its style only when that differs. The style names the fonts and does not say
            // which ones the app has by now, so it goes out once more. A text is sent for DIRTY_TEXT.
            if n.kind == Tag::TextInput {
                (*node).applied.text_meta = None;
            }
        }
    }

    pub unsafe fn load_stylesheet(&mut self, css: &str) {
        let first = self.css.is_empty();
        if self.css.add_stylesheet(css) {
            self.stylesheets_changed(first);
        }
    }

    pub unsafe fn replace_stylesheet(&mut self, css: &str) {
        let first = self.css.is_empty();
        self.css.replace_stylesheet(css);
        self.stylesheets_changed(first);
    }

    /// Set the stylesheet named `key` (`CssEngine::set_stylesheet`): a new key appends, a known
    /// key is replaced where it stands in the cascade order, empty `css` removes it. The next
    /// commit restyles every node when the stylesheets changed.
    pub unsafe fn set_stylesheet(&mut self, key: &str, css: &str) {
        let first = self.css.is_empty();
        if self.css.set_stylesheet(key, css) {
            self.stylesheets_changed(first);
        }
    }

    /// The stylesheets changed: every node restyles, and what the old stylesheets left on the
    /// nodes goes with them: the relational keys (hashes of what the old selectors tested) and,
    /// once no stylesheet is left, the `bake-css` styles of nodes back on the direct path.
    ///
    /// `first`: there was none before. A text then goes from no font family to the initial one, and the restyle calls
    /// these the same.
    unsafe fn stylesheets_changed(&mut self, first: bool) {
        self.clear_measurements();
        self.forget_signs();
        if self.css.is_empty() {
            self.mark_all_dirty_reset_css();
        } else {
            self.mark_all_dirty(if first { Texts::Send } else { Texts::Compare });
        }
    }

    pub unsafe fn set_root_insets(&mut self, top: f32, right: f32, bottom: f32, left: f32) {
        let next = [top, right, bottom, left];
        self.safe_insets = next;
        if self.css.set_safe_area(top, right, bottom, left) {
            self.mark_all_dirty(Texts::Compare);
        }
    }

    pub unsafe fn set_environment(&mut self, dark_mode: bool, dpr: f32, rtl: bool, locale: &str) {
        let mut changed = false;
        let dark_changed = self.dark_mode != dark_mode;
        if dark_changed {
            self.dark_mode = dark_mode;
            changed = true;
        }
        if dpr.is_finite() && self.dpr != dpr.max(0.5) {
            self.dpr = dpr.max(0.5);
            changed = true;
        }
        if self.rtl != rtl {
            self.rtl = rtl;
            changed = true;
        }
        if self.locale != locale {
            self.locale.clear();
            self.locale.push_str(locale);
            changed = true;
        }
        if changed {
            self.clear_measurements();
            self.css.set_environment(self.viewport_w, self.viewport_h, self.dark_mode, self.dpr);
            if dark_changed {
                self.motion.active.clear();
                self.motion.properties.clear();
                self.motion.active_transforms.clear();
                self.motion.active_heights.clear();
                self.mark_all_dirty_reset_css();
            } else {
                self.mark_all_dirty(Texts::Send);
            }
        }
    }

    /// Set the host's system text-size multiplier (Dynamic Type / Android `fontScale` / Windows
    /// Text size). Scales the initial root font size (`16px * clamp_font_scale(scale)`), so
    /// `rem`, `em`, font-size keywords, and RN numeric `fontSize`/`lineHeight` follow it while
    /// explicit `px` lengths do not.
    pub unsafe fn set_font_scale(&mut self, font_scale: f32) {
        let clamped = bake_css::clamp_font_scale(font_scale as f64) as f32;
        if (self.font_scale - clamped).abs() <= 1e-4 {
            return;
        }
        self.clear_measurements();
        self.font_scale = clamped;
        self.root_font_size = 16.0 * clamped;
        self.css.set_font_scale(clamped);
        self.mark_all_dirty_reset_css();
    }

    unsafe fn mark_all_dirty_reset_css(&mut self) {
        self.page_background_changed(page_background::Change::Document);
        self.child_changes.clear();
        self.layout_state.invalidate();
        unsafe fn walk(n: *mut Node) {
            if n.is_null() {
                return;
            }
            (*n).css_computed = None;
            (*n).dirty |= DIRTY_STYLE | DIRTY_INHERIT | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT;
            for &c in &(*n).children {
                walk(c);
            }
        }
        walk(self.root);
    }

    /// Every node restyles and is laid out again.
    pub(super) unsafe fn mark_all_dirty(&mut self, texts: Texts) {
        self.page_background_changed(page_background::Change::Document);
        // Until the next commit there may be no index to ask, so later changes would be missing.
        self.child_changes.clear();
        self.layout_state.invalidate();
        unsafe fn walk(n: *mut Node, bits: u16) {
            if n.is_null() {
                return;
            }
            (*n).dirty |= bits;
            for &c in &(*n).children {
                walk(c, bits);
            }
        }
        let bits = DIRTY_STYLE | DIRTY_INHERIT | DIRTY_LAYOUT | DIRTY_VISUAL;
        walk(self.root, if texts == Texts::Send { bits | DIRTY_TEXT } else { bits });
    }

    pub unsafe fn set_class_list(&mut self, node: *mut Node, class_str: &str) {
        if node.is_null() || (*node).removed {
            return;
        }
        let next: Vec<String> = class_str.split_whitespace().map(|s| s.to_owned()).collect();
        if (*node).classes == next {
            return;
        }
        (*node).classes = next;
        if !self.css.is_empty() {
            self.layout_state.invalidate();
            mark_dirty(node, DIRTY_STYLE | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT);
        }
    }

    /// Before a style pass: for each element whose selector inputs or children changed, restyle
    /// the elements whose selectors test it from another position, as the stylesheets'
    /// invalidation index says (Chromium's rules): its subtree when a relational input changed
    /// (`.open .x`, `.group:hover .x`) and its later siblings' subtrees with sibling
    /// combinators; with `:has()`, every ancestor that can hold one (and their earlier siblings
    /// when a `:has()` argument reaches siblings), with their subtrees when such a compound is
    /// not a subject (`.row:has(.on) .label`). A changed child list: `child_positions`.
    pub(super) unsafe fn invalidate_selectors(&mut self) {
        let Some((index, stale)) = self.css.begin_invalidation() else { return };
        if stale {
            self.child_changes.clear();
            // New stylesheets, new index: every node is already restyling, and each takes its
            // relational key under the new index, for the changes that come after.
            let mut stack = vec![self.root];
            while let Some(n) = stack.pop() {
                if n.is_null() {
                    continue;
                }
                (*n).relational_key = if (*n).is_root { None } else { Some(relational_key(n, index)) };
                stack.extend((*n).children.iter().copied());
            }
            return;
        }
        let mut sources: Vec<*mut Node> = Vec::new();
        let mut stack = vec![self.root];
        while let Some(n) = stack.pop() {
            if n.is_null() || (*n).removed {
                continue;
            }
            if (*n).dirty & (DIRTY_STYLE | DIRTY_CHILDREN) != 0 {
                sources.push(n);
            }
            if (*n).dirty & (DIRTY_SUBTREE | DIRTY_CHILDREN) != 0 || (*n).is_root {
                stack.extend((*n).children.iter().copied());
            }
        }
        let mut marks: Vec<(*mut Node, u16)> = Vec::new();
        // First, as a node without a relational key is new.
        for &parent in &sources {
            self.child_changes.mark(parent, index, &mut marks);
        }
        self.child_changes.clear();
        for &n in &sources {
            if (*n).is_root {
                continue;
            }
            // Relational inputs: what other elements' selectors test on this one.
            let key = relational_key(n, index);
            let before = (*n).relational_key.replace(key);
            if before.is_some_and(|b| b != key) {
                marks.push((n, DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE));
                if index.siblings {
                    let (_, following) = siblings(&*n);
                    for &x in following {
                        marks.push((x, DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE));
                    }
                }
            }
            if index.has {
                let bits = if index.has_relational { DIRTY_STYLE | DIRTY_RESTYLE_SUBTREE } else { DIRTY_STYLE };
                let mut cur = n;
                while !cur.is_null() && !(*cur).is_root {
                    let c = &*cur;
                    if index.has_subject(c.kind.css_tag_name(), c.id.as_deref(), &c.classes) {
                        marks.push((cur, bits));
                    }
                    if index.has_siblings {
                        let (preceding, _) = siblings(c);
                        for &x in preceding.iter().rev() {
                            if index.has_subject((*x).kind.css_tag_name(), (*x).id.as_deref(), &(*x).classes) {
                                marks.push((x, bits));
                            }
                        }
                    }
                    cur = c.parent;
                }
            }
        }
        if !marks.is_empty() {
            self.layout_state.invalidate();
        }
        for (n, bits) in marks {
            mark_dirty(n, bits | DIRTY_LAYOUT | DIRTY_VISUAL | DIRTY_TEXT);
        }
    }
}

/// A hash of what other elements' selectors test on `n` (`bake_css::InvalidationIndex`).
unsafe fn relational_key(n: *const Node, index: &bake_css::InvalidationIndex) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    let c = &*n;
    let all_classes = index.relational_any || index.relational_attrs.contains("class");
    for k in &c.classes {
        if all_classes || index.relational_classes.contains(k) {
            k.hash(&mut h);
        }
    }
    if let Some(id) = &c.id
        && (index.relational_any || index.relational_attrs.contains("id") || index.relational_ids.contains(id))
    {
        id.hash(&mut h);
    }
    for (name, value) in &c.attributes {
        if index.relational_any || index.relational_attrs.contains(&name.to_ascii_lowercase()) {
            name.hash(&mut h);
            value.hash(&mut h);
        }
    }
    (c.element_state.0 & index.relational_states.0).hash(&mut h);
    h.finish()
}

/// Split once per changed node. The marking pass cannot change the parent's children.
unsafe fn siblings(node: &Node) -> (&[*mut Node], &[*mut Node]) {
    let Some(parent) = node.parent.as_ref() else { return (&[], &[]) };
    let children = &parent.children;
    let Some(i) = children.iter().position(|&child| std::ptr::eq(child, node)) else {
        return (&[], &[]);
    };
    (&children[..i], &children[i + 1..])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ptr::null_mut;

    #[test]
    fn moving_a_trigger_changes_which_siblings_match_in_each_direction() {
        use bake_host::MockHostConfig;
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        unsafe {
            doc.load_stylesheet(".active ~ .item { opacity: 0.5 } .item:has(~ .active) { opacity: 0.25 }");
            let [left, trigger, right] = ["item", "active", "item"].map(|class| {
                let node = doc.create_baked_node(Tag::View);
                doc.set_class_list(node, class);
                doc.insert_node(doc.root, node, null_mut());
                node
            });
            doc.commit(390.0, 844.0);
            let opacity = || [left, trigger, right].map(|node| (*node).computed.opacity);
            assert_eq!(opacity(), [0.25, 1.0, 0.5]);

            doc.set_class_list(trigger, "");
            doc.commit(390.0, 844.0);
            assert_eq!(opacity(), [1.0; 3]);

            doc.insert_node(doc.root, trigger, left);
            doc.set_class_list(trigger, "active");
            doc.commit(390.0, 844.0);
            assert_eq!(opacity(), [0.5, 1.0, 0.5]);
        }
    }
}
