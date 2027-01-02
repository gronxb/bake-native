# port.py <file>: lets one of the two page tests run on main, where the page has no `page_extent`
import sys,re
p=sys.argv[1]; t=open(p).read()
if 'page_extent.rs' in p:
    t=t.replace('use bake_core::doc::PageExtent;\n','')
    t+='''
struct PageExtent { width: f32, height: f32, scrolls_sideways: bool }
impl std::fmt::Debug for PageExtent { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "{} {}", self.width, self.height) } }
trait Old { unsafe fn page_extent(&self) -> PageExtent; }
impl Old for MockDoc {
    /// What a page on main can reach: from one end to the other.
    unsafe fn page_extent(&self) -> PageExtent {
        let doc = &mut *(self as *const MockDoc).cast_mut();
        let root = doc.root;
        let was = ((*root).scroll_x, (*root).scroll_y);
        doc.scroll_to(root, -99999., -99999., false);
        let from = ((*root).scroll_x, (*root).scroll_y);
        doc.scroll_to(root, 99999., 99999., false);
        let to = ((*root).scroll_x, (*root).scroll_y);
        doc.scroll_to(root, was.0, was.1, false);
        PageExtent { width: 280. + to.0 - from.0, height: 160. + to.1 - from.1, scrolls_sideways: true }
    }
}
'''
    t='#![allow(invalid_reference_casting, dead_code, unused)]\n'+t if not t.startswith('//!') else re.sub(r'#!\[allow\(unsafe_op_in_unsafe_fn\)\]','#![allow(unsafe_op_in_unsafe_fn, dead_code, unused)]',t,1)
open(p,'w').write(t)
