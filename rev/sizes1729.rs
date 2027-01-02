use std::mem::size_of;
#[test]
fn sizes() {
    println!("InheritedStyle {} StyleComputed {} Node {}", size_of::<bake_core::style::InheritedStyle>(), size_of::<bake_core::style::StyleComputed>(), size_of::<bake_core::node::Node>());
}
