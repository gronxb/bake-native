//! Only for one measurement, not for a merge: how much stack each nested block takes in a layout, and how many of them
//! 512 KiB bear. Nothing overflows here: the leaf notes how deep its stack is, for 100 and for 200 blocks.
use std::hint::black_box;
use taffy::prelude::*;

/// The deepest address at which the leaf inside `depth` blocks is measured.
fn deepest(depth: usize) -> usize {
    let mut tree: TaffyTree<()> = TaffyTree::new();
    let block = Style { display: Display::Block, ..Style::default() };
    let mut node = tree.new_leaf_with_context(block.clone(), ()).unwrap();
    for _ in 0..depth {
        node = tree.new_with_children(block.clone(), &[node]).unwrap();
    }
    let space = Size { width: AvailableSpace::Definite(400.0), height: AvailableSpace::MaxContent };
    let mut deepest = usize::MAX;
    tree.compute_layout_with_measure(node, space, |inputs, _, _, style| {
        let here = black_box(0u8);
        deepest = deepest.min(black_box(&here) as *const u8 as usize);
        taffy::compute_leaf_layout(inputs, style, |_, _| 0.0, |_, _| Size { width: 30.0, height: 10.0 })
    })
    .unwrap();
    assert_eq!(tree.layout(node).unwrap().size.height, 10.0);
    deepest
}

#[test]
fn the_stack_of_nested_blocks() {
    // Both on one thread of its own, so that both start at the same place.
    let each = std::thread::Builder::new()
        .stack_size(64 << 20)
        .spawn(|| (deepest(100) - deepest(200)) / 100)
        .unwrap()
        .join()
        .unwrap();
    println!("BLOCK STACK: {each} bytes for each nested block, {} blocks in 512 KiB", (512 << 10) / each);
}
