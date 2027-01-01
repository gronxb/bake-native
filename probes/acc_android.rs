#[cfg(test)]
mod acc_android {
    #![allow(unsafe_op_in_unsafe_fn)]
    use super::*;
    use bake_core::{doc::Doc, tags::Tag};
    use bake_host::MockHostConfig;
    use std::fmt::Write;
    const NAME: &str = "android.tsv";
    include!("acc_common.inc");
    #[test]
    fn acc_android() {
        let (mut out, mut told) = (String::new(), 0);
        for c in cases() { unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let root = doc.root;
            let nodes = grow!(&mut *doc, root, c);
            let mut kept = String::new();
            for (k, step) in c.steps.iter().enumerate() {
                for (i, st) in step { doc.set_attr(nodes[*i], "style", Some(st)); }
                doc.commit(390., 844.);
                let now = text_extras(nodes[c.par], false).shadows;
                if k > 0 && now != kept { told += 1; }
                kept = now;
                writeln!(out, "{}\t{k}\t{kept}", c.id).unwrap();
            }
        } }
        save(out, told);
    }
}
