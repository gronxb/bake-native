//! Helpful misc. utilities such as a function to debug print a tree
mod math;
mod resolve;
pub(crate) mod sys;

pub use math::MaybeMath;
pub use resolve::{MaybeResolve, ResolveOrZero};

#[cfg(feature = "grid")]
mod front_back_vec_builder;
#[cfg(feature = "grid")]
pub(crate) use front_back_vec_builder::FrontBackVecBuilder;

#[doc(hidden)]
#[macro_use]
pub(crate) mod debug;

#[cfg(feature = "std")]
mod print;
#[cfg(feature = "std")]
pub use print::print_tree;
#[cfg(feature = "std")]
pub use print::write_tree;

#[cfg(feature = "parse")]
pub(crate) mod parse;
#[cfg(feature = "parse")]
pub use parse::{ParseError, ParseResult};

/// Deserialize a type `S` by deserializing a string, then using the `FromStr`
/// impl of `S` to create the result. The generic type `S` is not required to
/// implement `Deserialize`.
#[cfg(feature = "serde")]
pub(crate) fn deserialize_from_str<'de, S, D>(deserializer: D) -> Result<S, D::Error>
where
    S: for<'a> From<&'a str>,
    D: serde::Deserializer<'de>,
{
    let s: crate::util::sys::String = serde::Deserialize::deserialize(deserializer)?;
    Ok(S::from(&s))
}

static LAYOUT_UNITS: core::sync::atomic::AtomicBool = core::sync::atomic::AtomicBool::new(true);

#[inline]
pub(crate) fn layout_units_enabled() -> bool {
    LAYOUT_UNITS.load(core::sync::atomic::Ordering::Relaxed)
}

/// OCT patch 9: whether resolved percentages are LayoutUnits (default on). Off only for tests that
/// compare with an engine without them (the frozen Swift-core goldens).
pub fn set_layout_units(on: bool) {
    LAYOUT_UNITS.store(on, core::sync::atomic::Ordering::Relaxed);
}

/// Custom calc resolver callback for non-linear CSS math expressions (`min()`, `max()`, `clamp()`).
#[cfg(all(feature = "calc", feature = "std"))]
static CUSTOM_CALC_RESOLVER: std::sync::OnceLock<fn(u32, f32) -> f32> = std::sync::OnceLock::new();

/// Registers the custom calc resolver used for handles created by [`custom_calc_handle`].
#[cfg(all(feature = "calc", feature = "std"))]
pub fn set_custom_calc_resolver(resolver: fn(u32, f32) -> f32) {
    let _ = CUSTOM_CALC_RESOLVER.set(resolver);
}

/// Encodes a non-zero custom calc expression ID (`1 <= id < 2^29`) into a [`CalcHandle`].
/// High 32 bits are zero, distinguishing it from [`length_percentage_calc`] (whose high 32 bits
/// hold a non-zero `f32` fraction).
#[cfg(feature = "calc")]
pub fn custom_calc_handle(id: u32) -> crate::style::CalcHandle {
    assert!(id > 0 && id < (1 << 29), "custom_calc_handle id out of 29-bit range: {id}");
    crate::style::CalcHandle::from_bits(u64::from(id) << 3)
}

/// Returns the custom calc expression ID if `handle` was created by [`custom_calc_handle`].
#[cfg(feature = "calc")]
pub fn custom_calc_id(handle: crate::style::CalcHandle) -> Option<u32> {
    let bits = handle.to_bits();
    if (bits >> 32) == 0 {
        let id = (bits as u32) >> 3;
        if id > 0 { Some(id) } else { None }
    } else {
        None
    }
}

#[cfg(feature = "calc")]
const CALC_PX_STEPS: f32 = 1024.0;
/// The largest `f32` below 2^28: the length has 29 bits with its sign.
#[cfg(feature = "calc")]
const CALC_PX_LIMIT: f32 = 268_435_440.0;

/// OCT patch 10: a `calc(<length> + <percentage>)` as a [`CalcHandle`] that carries its value
/// in its bits (no side table): the percentage as a fraction (an `f32`, the high 32 bits, never
/// zero: a calc without a percentage is a plain length) and the length in whole 1/1024 px (the low
/// 32 bits shifted left by 3, the tag bits; +/- 262144 px, longer ones end there). Finer than a
/// LayoutUnit, because Blink cuts the sum and not its parts.
#[cfg(feature = "calc")]
pub fn length_percentage_calc(px: f32, fraction: f32) -> crate::style::CalcHandle {
    debug_assert!(fraction != 0.0);
    let units = (px * CALC_PX_STEPS).round().clamp(-CALC_PX_LIMIT, CALC_PX_LIMIT) as i32;
    let bits = (u64::from(fraction.to_bits()) << 32) | u64::from((units as u32) << 3);
    crate::style::CalcHandle::from_bits(bits)
}

/// OCT patch 10: resolves a [`length_percentage_calc`] or [`custom_calc_handle`] handle against a
/// percentage basis as Blink does (`CalculationValue::Evaluate` in float, then one LayoutUnit truncation).
#[cfg(feature = "calc")]
pub fn resolve_length_percentage_calc(handle: crate::style::CalcHandle, basis: f32) -> f32 {
    if let Some(id) = custom_calc_id(handle) {
        #[cfg(feature = "std")]
        if let Some(resolver) = CUSTOM_CALC_RESOLVER.get() {
            return layout_unit(resolver(id, basis));
        }
        return 0.0;
    }
    let bits = handle.to_bits();
    let fraction = f32::from_bits((bits >> 32) as u32);
    let px = ((bits as u32) as i32 >> 3) as f32 / CALC_PX_STEPS;
    layout_unit(px + basis * fraction)
}

/// OCT patch 9: a resolved percentage as Blink stores it, a LayoutUnit (whole 1/64 px, truncated
/// toward zero), in the px the caller lays out in: device px here. `EPS` (in 1/64 units) absorbs the f32
/// error of a product that lies on the grid; from 1024 px on, two steps of f32 are more than it.
/// Public (OCT patch 14) for the layout algorithms the caller runs through the inline hook.
#[inline]
pub fn layout_unit(v: f32) -> f32 {
    if !layout_units_enabled() {
        return v;
    }
    const EPS: f32 = 0.004;
    let u = v * 64.0;
    if !u.is_finite() {
        return v;
    }
    let t = u.trunc();
    let eps = EPS.max(u.abs() * 2.0 * f32::EPSILON);
    let q = if (u - t).abs() > 1.0 - eps { u.round() } else { t };
    q / 64.0
}
