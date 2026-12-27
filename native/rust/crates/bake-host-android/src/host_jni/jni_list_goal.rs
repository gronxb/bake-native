//! The goal of a scroll in a `<List>` for `BakeListGoalRule.kt`. The rule is in `bake_core::list_goal`.
use bake_core::list_goal::{self, Goal, Request};
use bake_core::list_place::RowEdit;
use jni::JNIEnv;
use jni::objects::{JClass, JIntArray};
use jni::sys::{jboolean, jfloat, jint};

/// `request` and the answer are a row or one of `LIST_GOAL_*`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeListGoalRule_nativeStart<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    request: jint,
    sticky: jboolean,
    target: jfloat,
    max_scroll: jfloat,
) -> jint {
    list_goal::start(Request::from_number(request), sticky != 0, target, max_scroll).number()
}

/// `at, removed, added` for each run.
fn row_edits(numbers: &[jint]) -> Vec<RowEdit> {
    let edit = |e: &[jint]| RowEdit { at: e[0] as u32, removed: e[1] as u32, added: e[2] as u32 };
    numbers.chunks_exact(3).map(edit).collect()
}

/// `edits` has the numbers of [`row_edits`]. Without them the goal ends.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeListGoalRule_nativeAfterRows<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    goal: jint,
    edits: JIntArray<'local>,
    count: jint,
    stays_at_start: jboolean,
) -> jint {
    let mut numbers = vec![0; env.get_array_length(&edits).unwrap_or(0).max(0) as usize];
    if env.get_int_array_region(&edits, 0, &mut numbers).is_err() {
        return Goal::None.number();
    }
    let count = u32::try_from(count).unwrap_or(0);
    list_goal::after_rows(Goal::from_number(goal), &row_edits(&numbers), count, stays_at_start != 0).number()
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeListGoalRule_nativeIsOver<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    goal: jint,
    moving: jboolean,
    viewport: jfloat,
    measured: jboolean,
) -> jboolean {
    jboolean::from(list_goal::is_over(Goal::from_number(goal), moving != 0, viewport, measured != 0))
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeListGoalRule_nativeViewEdge<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    pixel: jfloat,
) -> jfloat {
    list_goal::view_edge(pixel)
}
