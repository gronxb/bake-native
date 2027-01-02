# mut.py <name>: one wrong change in the checkout (cwd). With no name: the list.
import sys,re
T='native/rust/vendor/taffy/src/compute/'; X='.maybe_transfer_aspect_ratio(aspect_ratio, own_size)'; Y='.maybe_apply_aspect_ratio(aspect_ratio)'
F,A,G,I,O=(T+f for f in('flexbox.rs','grid/alignment.rs','grid/mod.rs','grid/types/grid_item.rs','oof.rs'))
def nth(s,a,b,ns):
    p=s.split(a); o=p[0]
    for i,q in enumerate(p[1:],1): o+=(b if i in ns else a)+q
    assert len(p)-1>=max(ns); return o
M={'whole-flex-layout':(F,X,Y,[1,2]),'whole-flex-constants':(F,X,Y,[3,4]),'whole-alignment':(A,X,Y,[1,2]),'whole-grid':(G,X,Y,[1,2]),'whole-grid-item':(I,X,Y,[1,2]),'whole-oof':(O,X,Y,[1,2]),
'flex-layout-min':(F,X,Y,[1]),'flex-layout-max':(F,X,Y,[2]),'flex-constants-min':(F,X,Y,[3]),'flex-constants-max':(F,X,Y,[4]),'alignment-min':(A,X,Y,[1]),'alignment-max':(A,X,Y,[2]),'grid-min':(G,X,Y,[1]),'grid-max':(G,X,Y,[2]),'grid-item-min':(I,X,Y,[1]),'grid-item-max':(I,X,Y,[2]),'oof-min':(O,X,Y,[1]),'oof-max':(O,X,Y,[2]),
'item-min':(F,'self.min_size.maybe_transfer_aspect_ratio(self.aspect_ratio, own_size)','self.min_size.maybe_apply_aspect_ratio(self.aspect_ratio)',[1]),'item-max':(F,'self.max_size.maybe_transfer_aspect_ratio(self.aspect_ratio, own_size)','self.max_size.maybe_apply_aspect_ratio(self.aspect_ratio)',[1]),
'item-auto-branch':(F,'if self.size_style.main(dir).is_auto() { self.size.with_main(dir, None) } else { self.size }','self.size',[1]),
'grid-gate':(G,'Some(_) if inputs.sizing_mode == SizingMode::InherentSize =>','Some(_) =>',[1])}
old=lambda v,r:f'({v}.min_size.maybe_apply_aspect_ratio({v}.aspect_ratio), {v}.max_size.maybe_apply_aspect_ratio({v}.aspect_ratio))'
M['item-base-size']=(F,'= child.transferred_limits(dir);','= '+old('child',0)+';',[1]); M['item-intrinsic']=(F,'= item.transferred_limits(dir);','= '+old('item',0)+';',[1]); M['item-cross']=(F,'= child.transferred_limits(constants.dir);','= '+old('child',0)+';',[1])
if len(sys.argv)<2: print(*M); sys.exit()
f,a,b,n=M[sys.argv[1]]; s=open(f).read(); t=nth(s,a,b,n); assert s!=t; open(f,'w').write(t)
