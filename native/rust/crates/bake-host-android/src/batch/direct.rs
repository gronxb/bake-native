//! The JNI envelope leaves the logical wire lanes unchanged. Only the last lane
//! differs physically: one native i32 dictionary index per string occurrence.
use super::PackedCommitBatch;
use std::collections::HashMap;

// Direct records precede the legacy lanes. Sequence numbers interleave
// them with creates, releases, text, etc. without copying their bytes at flush.
pub(super) fn header(dst: &mut [u32], sequence: usize, tag: u8, view: super::AndroidViewId) {
    let id = view.0 as u64;
    dst[..4].copy_from_slice(&[sequence as u32, tag as u32, id as u32, (id >> 32) as u32]);
}

pub(super) const MAX_STRINGS: usize = 4096;

#[derive(Default)]
pub(super) struct Dictionary {
    ids: HashMap<String, i32>,
    // Indices into the current batch, in dictionary insertion order.
    pub additions: Vec<usize>,
}

impl Dictionary {
    pub fn base(&self) -> i32 { self.ids.len() as i32 }
    /// A zero base replaces the receiver's dictionary (including on host restart).
    /// Retry once from an empty epoch on overflow, so no ID spans two epochs.
    pub fn encode(&mut self, strings: &[String], dst: &mut [u8]) -> i32 {
        'epoch: loop {
            self.additions.clear();
            let base = self.ids.len();
            for (index, (value, word)) in strings.iter().zip(dst.chunks_exact_mut(4)).enumerate() {
                let id = if let Some(&id) = self.ids.get(value) {
                    id
                } else {
                    if self.ids.len() == MAX_STRINGS {
                        self.ids.clear();
                        if base != 0 {
                            continue 'epoch;
                        }
                        // More distinct values than the entire cache in one commit.
                        // Send a one-shot table and retain none of it on either side.
                        self.additions.clear();
                        self.additions.extend(0..strings.len());
                        for (i, word) in dst.chunks_exact_mut(4).enumerate() {
                            word.copy_from_slice(&(i as i32).to_ne_bytes());
                        }
                        return 0;
                    }
                    let id = self.ids.len() as i32;
                    self.ids.insert(value.clone(), id);
                    self.additions.push(index);
                    id
                };
                word.copy_from_slice(&id.to_ne_bytes());
            }
            return base as i32;
        }
    }
}

pub(super) fn byte_len(batch: &PackedCommitBatch) -> Option<usize> {
    let words = batch
        .ints
        .len()
        .checked_add(batch.floats.len())?
        .checked_add(batch.strings.len())?;
    let size = batch
        .ops
        .len()
        .checked_next_multiple_of(4)?
        .checked_add(words.checked_mul(4)?)?;
    (size <= i32::MAX as usize).then_some(size)
}

/// [ops, pad to 4, i32, f32, string IDs]. Each lane length is a JNI argument.
pub(super) fn pack(
    batch: &PackedCommitBatch,
    bytes: &mut [u8],
    dictionary: &mut Dictionary,
) -> i32 {
    let (ops, tail) = bytes.split_at_mut(batch.ops.len().next_multiple_of(4));
    ops[..batch.ops.len()].copy_from_slice(&batch.ops);
    let (ints, tail) = tail.split_at_mut(batch.ints.len() * 4);
    let (floats, ids) = tail.split_at_mut(batch.floats.len() * 4);
    for (word, n) in ints.chunks_exact_mut(4).zip(&batch.ints) {
        word.copy_from_slice(&n.to_ne_bytes());
    }
    for (word, n) in floats.chunks_exact_mut(4).zip(&batch.floats) {
        word.copy_from_slice(&n.to_ne_bytes());
    }
    dictionary.encode(&batch.strings, ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aligned_native_lanes_and_repeated_ids_reuse_storage() {
        let batch = PackedCommitBatch {
            trace: vec![],
            ops: vec![1, 2, 3],
            ints: vec![i32::MIN],
            floats: vec![f32::from_bits(0xffc5_6789)],
            strings: vec!["same".into(), "".into(), "same".into()],
        };
        let mut dict = Dictionary::default();
        let mut bytes = vec![0; byte_len(&batch).unwrap()];
        assert_eq!(pack(&batch, &mut bytes, &mut dict), 0);
        assert_eq!(&bytes[..4], &[1, 2, 3, 0]);
        assert_eq!(&bytes[4..8], &i32::MIN.to_ne_bytes());
        assert_eq!(&bytes[8..12], &0xffc5_6789u32.to_ne_bytes());
        assert_eq!(&bytes[12..], &[0i32, 1, 0].map(i32::to_ne_bytes).concat());
        assert_eq!(dict.additions, [0, 1]);
        let storage = dict.additions.as_ptr();
        for _ in 0..1000 {
            assert_eq!(pack(&batch, &mut bytes, &mut dict), 2);
            assert!(dict.additions.is_empty());
            assert_eq!(dict.additions.as_ptr(), storage);
        }
    }

    #[test]
    fn restart_rewrites_old_ids_and_oversized_epoch_is_transient() {
        let mut dict = Dictionary::default();
        let values: Vec<_> = (0..=MAX_STRINGS).map(|i| i.to_string()).collect();
        let mut bytes = vec![0; values.len() * 4];
        dict.encode(&values[..MAX_STRINGS], &mut bytes);
        assert_eq!(dict.encode(&values[1..3], &mut bytes), MAX_STRINGS as i32);
        assert!(dict.additions.is_empty());
        assert_eq!(dict.encode(&values[MAX_STRINGS - 1..], &mut bytes), 0);
        assert_eq!(&bytes[..8], &[0i32, 1].map(i32::to_ne_bytes).concat());
        assert_eq!(dict.additions, [0, 1]);
        assert_eq!(dict.encode(&values, &mut bytes), 0);
        assert_eq!(dict.additions.len(), values.len());
        assert!(dict.ids.is_empty());
        assert_eq!(dict.encode(&values[..1], &mut bytes), 0);
        assert_eq!(dict.additions, [0]);
    }
}
