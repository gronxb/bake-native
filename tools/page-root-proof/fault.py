"""Plants one named fault in the product. Each place must be there exactly once."""
import sys

CORE = 'native/rust/crates/bake-core/src/'
BOX = CORE + 'layout/fixed_box.rs'
TEXT = CORE + 'doc/fixed_text.rs'
FAULTS = {
    'width-not-looked-at': (BOX, 'w <= self.leaf_width(id) && self.grid.css(self.grid.measured(h)) <= room', '{ let _ = w; self.grid.css(self.grid.measured(h)) <= room }'),
    'growing-page-too': (BOX, 'let end = if is_page && !self.page_fills(outer) { held } else { held.max(own_end) };', 'let end = held.max(own_end);'),
    'full-page-not-known': (BOX, 'if is_page && !self.page_fills(outer) { held }', 'if is_page { held }'),
    'old-content-not-compared': (BOX, 'if self.leaf_content_height(id) <= room { room } else { -1.0 }', 'room'),
    'shrunk-text-inside': (TEXT, '''(room.shrunk == Shrunk::No || self.layout.is_as_high(id, content.1))
            && (self.layout.ends_in_room(id, content, room.height) || self.layout.runs_out_alike(id, content))''',
        '''self.layout.ends_in_room(id, content, room.height)
            || ((room.shrunk == Shrunk::No || self.layout.is_as_high(id, content.1)) && self.layout.runs_out_alike(id, content))'''),
    'layer-from-the-page': (CORE + 'doc/layout_queries.rs', '_ if is_top_layer => return (0., 0.),', ''),
    'bare-page-as-high-as-the-window': (CORE + 'doc/page_style.rs', 'height: if wraps_content { Dim::Auto } else { Dim::Percent(100.) },', 'height: Dim::Percent(100.),'),
}
path, old, new = FAULTS[sys.argv[1]]
source = open(path).read()
assert source.count(old) == 1, f'{sys.argv[1]}: found {source.count(old)} times in {path}'
open(path, 'w').write(source.replace(old, new))
