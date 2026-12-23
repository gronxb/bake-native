//! A frame must release its node references before the next event can detach a target.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node,tags::Tag};
use std::ffi::c_void;
use support::{mock_doc,MockDoc};

unsafe fn moving_pair()->(Box<MockDoc>,[*mut Node;2]){
    let mut doc=mock_doc();
    doc.load_stylesheet(".row{width:60px;height:20px;transition:filter 800ms linear}.on{filter:blur(8px)}");
    // Tree-only ownership lets removal immediately reclaim an unpinned node.
    let rows=[doc.create_baked_node(Tag::View),doc.create_baked_node(Tag::View)];
    for row in rows{
        doc.insert_node(doc.root,row,std::ptr::null_mut());
        doc.set_class_list(row,"row");
    }
    doc.commit(100.,100.);
    for row in rows{doc.set_class_list(row,"row on");}
    doc.commit(100.,100.);
    doc.tick_motion_and_flush(0.);
    doc.tick_motion_and_flush(400.);
    (doc,rows)
}

#[test]
fn removal_while_running_does_not_revisit_the_detached_row(){
    unsafe{
        let (mut doc,[first,second])=moving_pair();
        let before=doc.live_nodes;
        let root=doc.root;
        doc.remove_node(root,first);
        assert_eq!(doc.live_nodes,before-1);
        assert_eq!(doc.motion.active_count(),1);
        doc.tick_motion_and_flush(600.);
        assert_eq!((*second).computed.filter_blur,6.);
        doc.tick_motion_and_flush(800.);
        assert_eq!((*second).computed.filter_blur,8.);
        assert!(doc.motion.is_empty());
        assert!(!doc.tick_motion_and_flush(810.));
    }
}

struct Callbacks{
    doc:*mut MockDoc,
    first:*mut Node,
    second:*mut Node,
    calls:Vec<*mut Node>,
}

unsafe extern "C" fn detach_other(ctx:*mut c_void,n:*mut Node,_:u8,_:*const u8,_:usize,_:f64){
    let state=&mut *ctx.cast::<Callbacks>();
    state.calls.push(n);
    if n==state.first{
        let doc=&mut *state.doc;
        doc.remove_node(doc.root,state.second);
        // Reuse of an address must not transfer the old completion to a new row.
        let replacement=doc.create_baked_node(Tag::View);
        doc.insert_node(doc.root,replacement,std::ptr::null_mut());
    }
}

#[test]
fn end_handler_removing_a_later_target_suppresses_its_pending_event(){
    unsafe{
        let (mut doc,[first,second])=moving_pair();
        let count=doc.live_nodes;
        let mut callbacks=Callbacks{doc:&mut *doc,first,second,calls:Vec::new()};
        let hooks=doc.hooks_mut();
        hooks.ctx=std::ptr::from_mut(&mut callbacks).cast();
        hooks.on_motion_end=Some(detach_other);
        doc.tick_motion_and_flush(800.);
        doc.drain_release_queue();
        assert_eq!(callbacks.calls,[first]);
        assert_eq!(doc.live_nodes,count);
        assert!(doc.motion.is_empty());
        assert!(!doc.tick_motion_and_flush(810.));
    }
}
