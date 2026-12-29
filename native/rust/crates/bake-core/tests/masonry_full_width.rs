use bake_core::list_masonry::MasonryLayout;
use bake_core::list_place::{Keep, RowEdit};

#[test]
fn headers_and_sections_span_the_viewport_and_appear_once() {
    let mut m = MasonryLayout::new(5, 150., true, 2, 8., 8.);
    m.set_full_width_rows(&[0, 3], 0., 200., 0.);
    for (i, h) in [90., 100., 150., 70., 100.].into_iter().enumerate() {
        m.set_measured(i, h, 0., 200., 0.);
    }
    let frames = [
        (0., 0., 408., 90.),
        (0., 98., 200., 100.),
        (208., 98., 200., 150.),
        (0., 256., 408., 70.),
        (0., 334., 200., 100.),
    ];
    for (i, expected) in frames.into_iter().enumerate() {
        assert_eq!(m.item_frame(i, 408.), expected);
    }
    assert_eq!(m.total_height(), 434.);
    assert!(m.items_in_band(90., 98.).is_empty());
    assert_eq!(m.items_in_band(98., 256.), [1, 2]);
    assert_eq!(m.items_in_band(256., 334.), [3]);
    assert_eq!(m.top_visible_anchor(m.item_top(3), 100., 0.), Some(3));
    let mut indices = [-1; 4];
    let mut packed = [0.; 16];
    assert_eq!(m.fill_items_in_band(0., 434., 408., &mut indices, Some(&mut packed)), 5);
    assert_eq!(indices, [0, 1, 2, 3]);
    assert_eq!(&packed[12..], [0., 256., 408., 70.]);
}

#[test]
fn spanning_rows_follow_edits_and_recycled_cards_lose_old_measurements() {
    let mut m = MasonryLayout::new(6, 50., true, 2, 8., 8.);
    m.set_full_width_rows(&[1, 5], 0., 60., 0.);
    m.set_measured(1, 80., 0., 60., 0.);
    m.set_measured(3, 120., 0., 60., 0.);
    let offset = m.item_top(1) + 5.;
    let edits = [RowEdit { at: 0, removed: 0, added: 2 }, RowEdit { at: 5, removed: 1, added: 0 }];
    let next = m.apply_edits(&edits, 7, offset, 60., Keep::Row { old: 1, new: 3 });
    assert_eq!(m.item_top(3) + 5., next);
    assert_eq!(m.set_full_width_rows(&[3], next, 60., 0.), next);
    assert_eq!(m.item_frame(3, 408.), (0., 116., 408., 80.));
    assert!(m.is_measured(3));
    assert!(!m.is_full_width(5));
    assert_eq!(m.item_frame(5, 408.).2, 200.);
    assert_eq!(m.item_height(5), 120.);
    m.set_full_width_rows(&[3, 5], next, 60., 0.);
    assert_eq!(m.item_width(5, 408.), 408.);
    assert!(!m.is_measured(5));
    assert_eq!(m.item_height(5), 50.);
    m.set_measured(5, 35., next, 60., 0.);
    m.set_full_width_rows(&[3], next, 60., 0.);
    assert!(!m.is_measured(5));
    assert_eq!(m.item_width(5, 408.), 200.);
    assert!(m.is_measured(3));
    m.set_full_width_rows(&[], next, 60., 0.);
    assert!(!m.is_full_width(3));
    assert!(!m.is_measured(3));
}

#[test]
fn all_spanning_rows_survive_column_changes_but_not_truncation() {
    let mut m = MasonryLayout::new(4, 30., true, 4, 8., 8.);
    m.set_full_width_rows(&[0, 1, 2, 3], 0., 40., 0.);
    assert_eq!(m.items_in_band(0., 144.), [0, 1, 2, 3]);
    assert_eq!(m.total_height(), 144.);
    for columns in [1, 3] {
        let scroll = m.sync_config(4, 30., true, columns, 8., 8., 80., 40., 0.);
        assert_eq!(scroll, 80.);
        assert_eq!(m.item_frame(3, 408.), (0., 114., 408., 30.));
    }
    m.sync_config(3, 30., true, 3, 8., 8., 0., 40., 0.);
    m.sync_config(4, 30., true, 3, 8., 8., 0., 40., 0.);
    assert!(!m.is_full_width(3));
    assert!(m.is_full_width(2));
}

#[test]
fn moving_a_section_across_the_viewport_keeps_the_anchor() {
    let mut m = MasonryLayout::new(20, 100., true, 2, 8., 8.);
    m.set_full_width_rows(&[2, 5, 8], 0., 140., 0.);
    let mut offset = m.item_top(5) + 15.;
    for (index, height, delta) in [(0, 135., 35.), (2, 120., 20.), (5, 90., 0.), (8, 45., 0.)] {
        let (changed, next) = m.set_measured(index, height, offset, 140., 0.);
        assert!(changed);
        assert_eq!(next, offset + delta);
        assert_eq!(next - m.item_top(5), 15.);
        assert_eq!(m.top_visible_anchor(next, 140., 0.), Some(5));
        offset = next;
    }
    let next = m.set_full_width_rows(&[2, 3, 5, 8], offset, 140., 0.);
    assert_eq!(next - m.item_top(5), 15.);
}

#[test]
fn collapsed_section_leaves_the_short_column_available_and_searchable() {
    let mut m = MasonryLayout::new(5, 50., true, 2, 8., 8.);
    m.set_full_width_rows(&[2, 4], 0., 100., 0.);
    m.set_measured(0, 180., 0., 100., 0.);
    m.set_measured(2, 0., 0., 100., 0.);
    assert_eq!(m.item_frame(2, 408.), (0., 180., 408., 0.));
    assert_eq!(m.item_top(3), 58.);
    assert_eq!(m.items_in_band(60., 100.), [0, 3]);
    assert_eq!(m.items_in_band(179., 180.), [0, 2]);
    assert!(m.items_in_band(180., 188.).is_empty());
    assert_eq!(m.item_top(4), 188.);
}

#[test]
fn three_thousand_mixed_lists_match_a_linear_scan() {
    let mut state = 351u32;
    let mut draw = |limit| {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state as usize % limit
    };
    for trial in 0..3000 {
        let columns = 1 + trial % 4;
        let n = 1 + draw(36);
        let gap = draw(16) as f32;
        let mut m = MasonryLayout::new(n, 50., true, columns, 8., gap);
        let spans: Vec<i32> = (0..n as i32).filter(|_| draw(4) == 0).collect();
        m.set_full_width_rows(&spans, 0., 200., 0.);
        let mut bottom = vec![0f32; columns];
        let mut frames = Vec::new();
        for i in 0..n {
            let h = if draw(7) == 0 { 0. } else { 1. + draw(200) as f32 };
            m.set_measured(i, h, 0., 200., 0.);
            let span = spans.contains(&(i as i32));
            let col =
                if span { 0 } else { (0..columns).min_by(|&a, &b| bottom[a].total_cmp(&bottom[b])).unwrap() };
            let end = if span { bottom.iter().copied().fold(0., f32::max) } else { bottom[col] };
            let top = if end > 0. && h > 0. { end + gap } else { end };
            if h > 0. {
                if span { bottom.fill(top + h) } else { bottom[col] = top + h }
            }
            let width = if span { 424. } else { 432. / columns as f32 - 8. };
            frames.push((col as f32 * (width + 8.), top, width, h));
        }
        assert_eq!(m.total_height(), bottom.into_iter().fold(0., f32::max));
        for (i, &frame) in frames.iter().enumerate() {
            assert_eq!(m.item_frame(i, 424.), frame, "trial {trial}, row {i}");
        }
        let y = draw(m.total_height() as usize + 1) as f32;
        let section = frames[draw(n)].1;
        for (min, max) in [(y, y + 1. + draw(160) as f32), (section, section + 1.), (-1., m.total_height() + 1.)] {
            let expected: Vec<_> = frames
                .iter()
                .enumerate()
                .filter_map(|(i, &(_, t, _, h))| (t + h > min && (t < max || h == 0. && t == max)).then_some(i))
                .collect();
            assert_eq!(m.items_in_band(min, max), expected, "trial {trial} band {min}..{max}");
            let mut indices = [-1; 36];
            let mut packed = [0.; 144];
            let count = m.fill_items_in_band(min, max, 424., &mut indices, Some(&mut packed));
            assert_eq!(count, expected.len());
            for (j, &i) in expected.iter().enumerate() {
                assert_eq!(indices[j], i as i32);
                let (x, top, w, h) = frames[i];
                assert_eq!(&packed[4 * j..4 * j + 4], [x, top, w, h]);
            }
        }
    }
}

#[test]
fn changing_column_gap_only_invalidates_rows_that_change_width() {
    let mut m = MasonryLayout::new(4, 100., true, 2, 8., 8.);
    m.set_full_width_rows(&[1], 0., 100., 0.);
    m.set_measured(0, 160., 0., 100., 0.);
    m.set_measured(1, 40., 0., 100., 0.);
    let offset = m.sync_config(4, 100., true, 2, 16., 8., 175., 100., 0.);
    assert_eq!(m.item_width(0, 408.), 196.);
    assert!(!m.is_measured(0));
    assert_eq!(m.item_height(0), 100.);
    assert!(m.is_measured(1));
    assert_eq!(m.item_height(1), 40.);
    assert_eq!(offset - m.item_top(1), 7.);
    m.sync_config(4, 100., true, 1, 16., 8., 0., 100., 0.);
    m.set_measured(0, 36., 0., 100., 0.);
    m.sync_config(4, 100., true, 1, 24., 8., 0., 100., 0.);
    assert!(m.is_measured(0));
    assert_eq!(m.item_height(0), 36.);
}
