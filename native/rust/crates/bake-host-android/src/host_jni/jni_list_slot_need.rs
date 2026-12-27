//! The slots that a `<List>` asks for, for `BakeListSlotNeed.kt`. The rule is in `bake_core::list_slot_need`.
use bake_core::list_slot_need::{LaidOutRow, SlotNeed};
use jni::JNIEnv;
use jni::objects::{JClass, JIntArray};
use jni::sys::{jint, jintArray};

/// `laid_out` has `row, facts` for each of its `count` rows, with the bits of [`LaidOutRow`]. The answer has
/// `slot, row` for each slot, the last one first. Null only with a Java exception pending.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeListSlotNeedRule_nativeAsk<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    laid_out: JIntArray<'local>,
    count: jint,
    closed: JIntArray<'local>,
    short: jint,
    slots: jint,
    asked: jint,
) -> jintArray {
    let answer = || -> jni::errors::Result<jintArray> {
        let mut rows = vec![0; 2 * count.max(0) as usize];
        env.get_int_array_region(&laid_out, 0, &mut rows)?;
        let mut runs = vec![0; env.get_array_length(&closed)?.max(0) as usize];
        env.get_int_array_region(&closed, 0, &mut runs)?;
        let rows = rows.chunks_exact(2).map(|row| LaidOutRow::from_facts(row[0] as u32, row[1] as u32));
        let runs = runs.iter().map(|&row| row as u32);
        let mut need = SlotNeed { asked: asked.max(0) as usize, ..SlotNeed::default() };
        let asks = need.ask(rows, runs, short.max(0) as usize, slots.max(0) as usize, || true);
        let asks: Vec<jint> = asks.iter().flat_map(|&(slot, row)| [slot as jint, row as jint]).collect();
        let out = env.new_int_array(asks.len() as jint)?;
        env.set_int_array_region(&out, 0, &asks)?;
        Ok(out.into_raw())
    };
    answer().unwrap_or(std::ptr::null_mut())
}
