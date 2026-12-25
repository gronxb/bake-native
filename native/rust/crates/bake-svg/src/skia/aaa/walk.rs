//! Active edge list (`List`) and analytic AA scanline walkers (`walk_convex_edges`, `walk_edges`).

use super::super::FillType;
use super::alpha::{blit_trapezoid_row, fixed_to_alpha, partial_alpha_fixed};
use super::blitter::Blitter;
use super::edge::{Edge, NONE};
use super::fixed::{
    ACCURACY, Fixed, MAX_S32, ONE, ceil_to_fixed, ceil_to_int, fixed_mul, floor_to_int,
    int_to_fixed, sat_add, sat_sub,
};

pub(super) struct List {
    pub e: Vec<Edge>,
}

pub(super) const HEAD: usize = 0;
pub(super) const TAIL: usize = 1;

impl List {
    fn remove(&mut self, i: usize) {
        let (p, n) = (self.e[i].prev, self.e[i].next);
        self.e[p].next = n;
        self.e[n].prev = p;
    }
    fn insert_after(&mut self, i: usize, after: usize) {
        let an = self.e[after].next;
        self.e[i].prev = after;
        self.e[i].next = an;
        self.e[an].prev = i;
        self.e[after].next = i;
    }
    fn backward_insert_based_on_x(&mut self, i: usize) {
        let x = self.e[i].x;
        let mut prev = self.e[i].prev;
        while self.e[prev].prev != NONE && self.e[prev].x > x {
            prev = self.e[prev].prev;
        }
        if self.e[prev].next != i {
            self.remove(i);
            self.insert_after(i, prev);
        }
    }
    fn backward_insert_start(&self, mut prev: usize, x: Fixed) -> usize {
        while self.e[prev].prev != NONE && self.e[prev].x > x {
            prev = self.e[prev].prev;
        }
        prev
    }
}

/// Counts the steps of one walk: 8,191 rows of at most four steps each, and some for the edges.
/// More would mean that the work follows the size of a shape and not that of what is shown.
#[cfg(test)]
pub(super) mod steps {
    use std::cell::Cell;

    const MOST: u32 = 8191 * 4 + 1000;
    thread_local!(static TAKEN: Cell<u32> = const { Cell::new(0) });

    pub fn start() {
        TAKEN.set(0);
    }

    pub fn take() {
        TAKEN.set(TAKEN.get() + 1);
        assert!(TAKEN.get() <= MOST, "a walk takes more than {MOST} steps");
    }
}

fn update_next_next_y(y: Fixed, next_y: Fixed, nny: &mut Fixed) {
    if y > next_y && y < *nny {
        *nny = y;
    }
}

fn check_intersection(l: &List, i: usize, next_y: Fixed, nny: &mut Fixed) {
    let p = l.e[i].prev;
    if l.e[p].prev != NONE && l.e[p].x.wrapping_add(l.e[p].dx) > l.e[i].x.wrapping_add(l.e[i].dx) {
        *nny = next_y + (ONE >> ACCURACY);
    }
}

fn check_intersection_fwd(l: &List, i: usize, next_y: Fixed, nny: &mut Fixed) {
    let n = l.e[i].next;
    if l.e[n].next != NONE && l.e[i].x.wrapping_add(l.e[i].dx) > l.e[n].x.wrapping_add(l.e[n].dx) {
        *nny = next_y + (ONE >> ACCURACY);
    }
}

fn insert_new_edges(l: &mut List, mut new_edge: usize, y: Fixed, nny: &mut Fixed) {
    if l.e[new_edge].upper_y > y {
        update_next_next_y(l.e[new_edge].upper_y, y, nny);
        return;
    }
    let prev = l.e[new_edge].prev;
    if l.e[prev].x <= l.e[new_edge].x {
        while l.e[new_edge].upper_y <= y {
            check_intersection(l, new_edge, y, nny);
            update_next_next_y(l.e[new_edge].lower_y, y, nny);
            new_edge = l.e[new_edge].next;
        }
        update_next_next_y(l.e[new_edge].upper_y, y, nny);
        return;
    }
    let mut start = l.backward_insert_start(prev, l.e[new_edge].x);
    loop {
        let next = l.e[new_edge].next;
        let mut goto_next = false;
        loop {
            if l.e[start].next == new_edge {
                goto_next = true;
                break;
            }
            let after = l.e[start].next;
            if l.e[after].x >= l.e[new_edge].x {
                break;
            }
            start = after;
        }
        if !goto_next {
            l.remove(new_edge);
            l.insert_after(new_edge, start);
        }
        check_intersection(l, new_edge, y, nny);
        check_intersection_fwd(l, new_edge, y, nny);
        update_next_next_y(l.e[new_edge].lower_y, y, nny);
        start = new_edge;
        new_edge = next;
        if l.e[new_edge].upper_y > y {
            break;
        }
    }
    update_next_next_y(l.e[new_edge].upper_y, y, nny);
}

fn edges_too_close(l: &List, prev: usize, next: usize, lower_y: Fixed) -> bool {
    next != NONE && prev != NONE && l.e[next].upper_y < lower_y && l.e[prev].x.wrapping_add(ONE) >= l.e[next].x.wrapping_sub(l.e[next].dx.wrapping_abs())
}

fn edges_too_close_rite(prev_rite: i32, ul: Fixed, ll: Fixed) -> bool {
    prev_rite > floor_to_int(ul) || prev_rite > floor_to_int(ll)
}

fn is_smooth_enough_one(l: &List, this: usize, next: usize) -> bool {
    let t = &l.e[this];
    if t.curve_count < 0 {
        let dd = t.curve_shift as i32;
        return (t.cdx.wrapping_abs() >> 1) >= (t.cddx.wrapping_abs() >> dd)
            && (t.cdy.wrapping_abs() >> 1) >= (t.cddy.wrapping_abs() >> dd)
            && (t.cdy.wrapping_sub(t.cddy >> dd) >> t.to_fixed_shift) >= ONE;
    } else if t.curve_count > 0 {
        return (t.qdx.wrapping_abs() >> 1) >= t.qddx.wrapping_abs()
            && (t.qdy.wrapping_abs() >> 1) >= t.qddy.wrapping_abs()
            && (t.qdy.wrapping_sub(t.qddy) >> t.curve_shift) >= ONE;
    }
    let n = &l.e[next];
    sat_sub(n.dx, t.dx).wrapping_abs() <= ONE && n.lower_y.wrapping_sub(n.upper_y) >= ONE
}

fn is_smooth_enough(l: &List, left: usize, rite: usize, curr: usize, stop_y: i32) -> bool {
    if l.e[curr].upper_y >= (stop_y as u32).wrapping_shl(16) as i32 {
        return false;
    }
    if l.e[left].lower_y.wrapping_add(ONE) < l.e[rite].lower_y {
        return is_smooth_enough_one(l, left, curr);
    } else if l.e[left].lower_y > l.e[rite].lower_y.wrapping_add(ONE) {
        return is_smooth_enough_one(l, rite, curr);
    }
    let mut curr = curr;
    let mut next_curr = l.e[curr].next;
    if l.e[next_curr].upper_y >= stop_y.wrapping_shl(16) {
        return false;
    }
    if l.e[next_curr].upper_x < l.e[curr].upper_x {
        core::mem::swap(&mut curr, &mut next_curr);
    }
    is_smooth_enough_one(l, left, curr) && is_smooth_enough_one(l, rite, next_curr)
}

fn update_edge(l: &mut List, i: usize) -> bool {
    l.e[i].update()
}

#[allow(clippy::too_many_arguments)]
pub(super) fn walk_convex_edges<B: Blitter>(l: &mut List, b: &mut B, _start_y: i32, stop_y: i32, left_bound: Fixed, rite_bound: Fixed) {
    let mut left_e = l.e[HEAD].next;
    let mut rite_e = l.e[left_e].next;
    let mut curr_e = l.e[rite_e].next;
    let mut y = l.e[left_e].upper_y.max(l.e[rite_e].upper_y);
    #[cfg(test)]
    steps::start();
    loop {
        #[cfg(test)]
        steps::take();
        while l.e[left_e].lower_y <= y || l.e[rite_e].lower_y <= y {
            while l.e[left_e].lower_y <= y {
                if !update_edge(l, left_e) {
                    if floor_to_int(l.e[curr_e].upper_y) >= stop_y {
                        return;
                    }
                    left_e = curr_e;
                    curr_e = l.e[curr_e].next;
                }
            }
            while l.e[rite_e].lower_y <= y {
                if !update_edge(l, rite_e) {
                    if floor_to_int(l.e[curr_e].upper_y) >= stop_y {
                        return;
                    }
                    rite_e = curr_e;
                    curr_e = l.e[curr_e].next;
                }
            }
            let prev_y = y;
            y = y.max(l.e[left_e].upper_y).max(l.e[rite_e].upper_y);
            b.flush_if_y_changed(prev_y, y);
        }
        if floor_to_int(y) >= stop_y {
            break;
        }
        l.e[left_e].go_y(y);
        l.e[rite_e].go_y(y);
        if l.e[left_e].x > l.e[rite_e].x || (l.e[left_e].x == l.e[rite_e].x && l.e[left_e].dx > l.e[rite_e].dx) {
            core::mem::swap(&mut left_e, &mut rite_e);
        }
        let mut local_bot = l.e[left_e].lower_y.min(l.e[rite_e].lower_y);
        if is_smooth_enough(l, left_e, rite_e, curr_e, stop_y) {
            local_bot = ceil_to_fixed(local_bot);
        }
        local_bot = local_bot.min(int_to_fixed(stop_y));
        // Every step goes down. One that does not would be repeated for ever.
        if local_bot <= y {
            return;
        }
        let mut left = l.e[left_e].x.clamp(left_bound, rite_bound.max(left_bound));
        let d_left = l.e[left_e].dx;
        let mut rite = l.e[rite_e].x.clamp(left_bound, rite_bound.max(left_bound));
        let d_rite = l.e[rite_e].dx;
        if (d_left | d_rite) == 0 {
            let full_left = ceil_to_int(left);
            let full_rite = floor_to_int(rite);
            let mut partial_left = int_to_fixed(full_left) - left;
            let mut partial_rite = rite - int_to_fixed(full_rite);
            let full_top = ceil_to_int(y);
            let full_bot = floor_to_int(local_bot);
            let mut partial_top = int_to_fixed(full_top) - y;
            let mut partial_bot = local_bot - int_to_fixed(full_bot);
            if full_top > full_bot {
                partial_top -= ONE - partial_bot;
                partial_bot = 0;
            }
            let _ = (&mut partial_left, &mut partial_rite);
            if full_rite >= full_left {
                if partial_top > 0 {
                    if partial_left > 0 {
                        b.anti_h1(full_left - 1, full_top - 1, fixed_to_alpha(fixed_mul(partial_top, partial_left)));
                    }
                    b.anti_hn(full_left, full_top - 1, full_rite - full_left, fixed_to_alpha(partial_top));
                    if partial_rite > 0 {
                        b.anti_h1(full_rite, full_top - 1, fixed_to_alpha(fixed_mul(partial_top, partial_rite)));
                    }
                    b.flush_if_y_changed(y, y + partial_top);
                }
                if full_bot > full_top && (full_rite > full_left || fixed_to_alpha(partial_left) > 0 || fixed_to_alpha(partial_rite) > 0) {
                    b.real_anti_rect(full_left - 1, full_top, full_rite - full_left, full_bot - full_top, fixed_to_alpha(partial_left), fixed_to_alpha(partial_rite));
                }
                if partial_bot > 0 {
                    if partial_left > 0 {
                        b.anti_h1(full_left - 1, full_bot, fixed_to_alpha(fixed_mul(partial_bot, partial_left)));
                    }
                    b.anti_hn(full_left, full_bot, full_rite - full_left, fixed_to_alpha(partial_bot));
                    if partial_rite > 0 {
                        b.anti_h1(full_rite, full_bot, fixed_to_alpha(fixed_mul(partial_bot, partial_rite)));
                    }
                }
            } else {
                let width = rite - left;
                if width > 0 {
                    if partial_top > 0 {
                        b.anti_hn(full_left - 1, full_top - 1, 1, fixed_to_alpha(fixed_mul(partial_top, width)));
                        b.flush_if_y_changed(y, y + partial_top);
                    }
                    if full_bot > full_top {
                        b.real_v(full_left - 1, full_top, full_bot - full_top, fixed_to_alpha(width));
                    }
                    if partial_bot > 0 {
                        b.anti_hn(full_left - 1, full_bot, 1, fixed_to_alpha(fixed_mul(partial_bot, width)));
                    }
                }
            }
            y = local_bot;
        } else {
            const SNAP_DIGIT: Fixed = ONE >> 4;
            const SNAP_HALF: Fixed = SNAP_DIGIT >> 1;
            const SNAP_MASK: Fixed = -1 ^ (SNAP_DIGIT - 1);
            left += SNAP_HALF;
            rite += SNAP_HALF;
            let min_x = left_bound + SNAP_HALF;
            let max_x = rite_bound + SNAP_HALF;
            let clampx = |v: Fixed| v.max(min_x).min(max_x.max(min_x));
            let mut count = ceil_to_int(local_bot) - floor_to_int(y);
            let l_dy = l.e[left_e].dy;
            let r_dy = l.e[rite_e].dy;
            if count > 1 {
                if (y as u32 & 0xFFFF_0000) as i32 != y {
                    count -= 1;
                    let next_y = ceil_to_fixed(y + 1);
                    let d_y = next_y - y;
                    let next_left = clampx(sat_add(left, fixed_mul(d_left, d_y)));
                    let next_rite = clampx(sat_add(rite, fixed_mul(d_rite, d_y)));
                    blit_trapezoid_row(b, y >> 16, left & SNAP_MASK, rite & SNAP_MASK, next_left & SNAP_MASK, next_rite & SNAP_MASK, l_dy, r_dy, partial_alpha_fixed(0xFF, d_y), false);
                    b.flush_if_y_changed(y, next_y);
                    left = next_left;
                    rite = next_rite;
                    y = next_y;
                }
                while count > 1 {
                    #[cfg(test)]
                    steps::take();
                    count -= 1;
                    let next_y = y + ONE;
                    let next_left = clampx(sat_add(left, d_left));
                    let next_rite = clampx(sat_add(rite, d_rite));
                    blit_trapezoid_row(b, y >> 16, left & SNAP_MASK, rite & SNAP_MASK, next_left & SNAP_MASK, next_rite & SNAP_MASK, l_dy, r_dy, 0xFF, false);
                    b.flush_if_y_changed(y, next_y);
                    left = next_left;
                    rite = next_rite;
                    y = next_y;
                }
            }
            let d_y = local_bot - y;
            let next_left = clampx(sat_add(left, fixed_mul(d_left, d_y)));
            let next_rite = clampx(sat_add(rite, fixed_mul(d_rite, d_y)));
            blit_trapezoid_row(b, y >> 16, left & SNAP_MASK, rite & SNAP_MASK, next_left & SNAP_MASK, next_rite & SNAP_MASK, l_dy, r_dy, partial_alpha_fixed(0xFF, d_y), false);
            b.flush_if_y_changed(y, local_bot);
            left = next_left;
            rite = next_rite;
            y = local_bot;
            left -= SNAP_HALF;
            rite -= SNAP_HALF;
        }
        l.e[left_e].x = left;
        l.e[rite_e].x = rite;
        l.e[left_e].y = y;
        l.e[rite_e].y = y;
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn walk_edges<B: Blitter>(l: &mut List, fill: FillType, b: &mut B, start_y: i32, stop_y: i32, left_clip: Fixed, right_clip: Fixed, skip_intersect: bool) {
    l.e[HEAD].x = left_clip;
    l.e[HEAD].upper_x = left_clip;
    l.e[TAIL].x = right_clip;
    l.e[TAIL].upper_x = right_clip;
    let first = l.e[HEAD].next;
    let mut y = l.e[first].upper_y.max(int_to_fixed(start_y));
    let mut nny = MAX_S32;
    {
        let mut e = l.e[HEAD].next;
        while l.e[e].upper_y <= y {
            l.e[e].go_y(y);
            update_next_next_y(l.e[e].lower_y, y, &mut nny);
            e = l.e[e].next;
        }
        update_next_next_y(l.e[e].upper_y, y, &mut nny);
    }
    let winding_mask = if fill == FillType::EvenOdd { 1 } else { -1 };
    #[cfg(test)]
    steps::start();
    loop {
        #[cfg(test)]
        steps::take();
        let mut w = 0i32;
        let mut in_interval = false;
        let mut prev_x = l.e[HEAD].x;
        let mut next_y = nny.min(ceil_to_fixed(y + 1));
        let mut curr_e = l.e[HEAD].next;
        let mut left_e = HEAD;
        let mut left = left_clip;
        let mut left_dy = 0;
        let mut prev_rite = floor_to_int(left_clip);
        nny = MAX_S32;
        let mut y_shift = 0;
        if (next_y - y) & (ONE >> 2) != 0 {
            y_shift = 2;
            next_y = y + (ONE >> 2);
        } else if (next_y - y) & (ONE >> 1) != 0 {
            y_shift = 1;
        }
        if next_y <= y {
            return;
        }
        let full = fixed_to_alpha(next_y - y);
        let no_real_base = false;
        while l.e[curr_e].upper_y <= y {
            w += l.e[curr_e].winding as i32;
            let prev_in = in_interval;
            in_interval = (w & winding_mask) != 0;
            let is_left = in_interval && !prev_in;
            let is_rite = !in_interval && prev_in;
            if is_rite {
                let mut rite = l.e[curr_e].x;
                l.e[curr_e].go_y_shift(next_y, y_shift);
                let next_left = left_clip.max(l.e[left_e].x);
                rite = right_clip.min(rite);
                let next_rite = right_clip.min(l.e[curr_e].x);
                let cn = l.e[curr_e].next;
                let no_real = no_real_base || (full == 0xFF && (edges_too_close_rite(prev_rite, left, l.e[left_e].x) || edges_too_close(l, curr_e, cn, next_y)));
                blit_trapezoid_row(b, y >> 16, left, rite, next_left, next_rite, left_dy, l.e[curr_e].dy, full, no_real);
                prev_rite = ceil_to_int(rite.max(l.e[curr_e].x));
            } else {
                if is_left {
                    left = l.e[curr_e].x.max(left_clip);
                    left_dy = l.e[curr_e].dy;
                    left_e = curr_e;
                }
                l.e[curr_e].go_y_shift(next_y, y_shift);
            }
            let next = l.e[curr_e].next;
            while l.e[curr_e].lower_y <= next_y {
                if l.e[curr_e].curve_count < 0 {
                    l.e[curr_e].keep_continuous_cubic();
                    if !l.e[curr_e].update_cubic() {
                        break;
                    }
                } else if l.e[curr_e].curve_count > 0 {
                    l.e[curr_e].keep_continuous_quad();
                    if !l.e[curr_e].update_quadratic() {
                        break;
                    }
                } else {
                    break;
                }
            }
            if l.e[curr_e].lower_y <= next_y {
                l.remove(curr_e);
            } else {
                update_next_next_y(l.e[curr_e].lower_y, next_y, &mut nny);
                let new_x = l.e[curr_e].x;
                if new_x < prev_x {
                    l.backward_insert_based_on_x(curr_e);
                } else {
                    prev_x = new_x;
                }
                if !skip_intersect {
                    check_intersection(l, curr_e, next_y, &mut nny);
                }
            }
            curr_e = next;
        }
        if in_interval {
            let lp = l.e[left_e].prev;
            let no_real = no_real_base || (full == 0xFF && edges_too_close(l, lp, left_e, next_y));
            let nl = left_clip.max(l.e[left_e].x);
            blit_trapezoid_row(b, y >> 16, left, right_clip, nl, right_clip, left_dy, 0, full, no_real);
        }
        y = next_y;
        if y >= int_to_fixed(stop_y) {
            break;
        }
        insert_new_edges(l, curr_e, y, &mut nny);
    }
}
