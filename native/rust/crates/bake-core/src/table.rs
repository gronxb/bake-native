//! Table layout: a `<table>` and its parts, laid out by their tags as Chromium does (LayoutNG's
//! table algorithm: CSS 2.1 §17.5.2.2 automatic table layout, css-tables-3 §3.9 width
//! distribution). The user-agent sheet keeps every part `display: block`; taffy reaches a table
//! through the inline hook (vendored taffy patch 4: [`hook`]), which lays out its captions, row
//! groups, rows and cells itself. Each cell's children sit in an anonymous content box
//! ([`crate::layout::TaffyLayout`] makes it), so `vertical-align` moves the content box, never
//! the children a cached layout placed.
//!
//! - Columns: each column's min-content and max-content widths are the widest of its cells'
//!   (a cell with a fixed `width` makes its column constrained: its max is that width, at least
//!   its min). The table's width (its `width`, or the available width clamped to its min and max)
//!   is never below the columns' mins; it is distributed over the columns with Chromium's guesses
//!   (min, specified, max, above max), each column's share truncated to a LayoutUnit and the last
//!   growing column taking the remainder.
//! - Rows: as tall as their tallest cell (a cell's `height` is a minimum) or their own `height`;
//!   every cell fills its row, its content box placed by `vertical-align` (top, middle, bottom).
//! - Groups: the first `<thead>` on top, the first `<tfoot>` at the bottom, the rest in order;
//!   captions above or below the grid (`caption-side`), as wide as the table less their margins.
//! - `border-collapse: collapse`: each line between cells has the winning border of the cells,
//!   rows, row groups and table that meet on it (CSS 2.1 §17.6.2.1); each cell's layout border is
//!   half of its lines, the table's is half of its outer lines. The cells paint the lines, rows,
//!   groups and the table none ([`collapsed_sides`]); [`painted`] splits each line between the
//!   cells on its two sides where Chromium paints it.
//!
//! What is not laid out here fails closed instead ([`unsupported_reason`]): `separate` borders
//! (and their `border-spacing`), cells aligned by baseline, collapsed lines on the table's outer
//! edges or not solid, rowspan, percentage or min / max sizes on cells, a table height, cells
//! with `colSpan` that Chromium would widen columns for.
#![allow(unsafe_op_in_unsafe_fn)]

mod borders;
mod layout;
mod model;
mod sizing;
mod validate;

pub use borders::{collapsed_sides, forget_lines, painted, Edge, Lines, Sides};
pub use layout::hook;
pub use model::{colspan, Cell, Group, Row, Table};
pub use validate::unsupported_reason;
