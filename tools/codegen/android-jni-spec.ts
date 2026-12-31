// BakeViewHost instance methods, in lookup order. Rust field names derive from Kotlin.
export const callbacks = {
  common: [
    ['resolveView', '(J)Landroid/view/View;'],
    ['setCustomPayload', '(Landroid/view/View;ILjava/lang/String;)V'],
    ['presentCanvas', '(Landroid/view/View;IILjava/nio/ByteBuffer;)V'],
    ['setBackdropBlur', '(Landroid/view/View;F)V'],
    ['applyEffectsBitmap', '(Landroid/view/View;FFFFIILjava/nio/ByteBuffer;)V'],
    ['clearEffectsBitmap', '(Landroid/view/View;)V'],
    ['applyTextExtras', '(Landroid/view/View;Ljava/lang/String;ILjava/lang/String;IF)V'],
    ['runAdvances', '(Ljava/lang/String;Ljava/lang/String;FIZZI[I)[F'],
    ['measureStyledText', '(Ljava/lang/String;Ljava/lang/String;FIZIFII)J'],
    ['signWidth', '(Ljava/lang/String;Ljava/lang/String;FIZI)F'],
    ['styledFontMetrics', '(Ljava/lang/String;FIZI)[F'],
    ['appliedListRows', '(Landroid/view/View;)I'],
    ['applyListRows', '(Landroid/view/View;I[III)V'],
    ['applyListItems', '(Landroid/view/View;[I)V'],
    ['applyListFullWidthRows', '(Landroid/view/View;[I)V'],
    ['applyListScrollToIndex', '(Landroid/view/View;IIZ)V'],
    ['setBackgroundImage', '(Landroid/view/View;Ljava/lang/String;IIZZFFFFFFFF)V'],
    ['onMotionEnd', '(JZLjava/lang/String;D)V'],
    ['measureText', '(Ljava/lang/String;FIIF)J'],
    ['fontMetrics', '(FI)[F'],
  ],
  hermes: [
    ['scheduleTimeout', '(IDZ)V'],
    ['cancelTimeout', '(I)V'],
    ['requestRaf', '(I)V'],
    ['cancelRaf', '(I)V'],
    ['invokeModuleJsi', '(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;'],
    [
      'invokeViewCommandJsi',
      '(Landroid/view/View;JLjava/lang/String;Ljava/lang/String;Ljava/lang/Object;)[Ljava/lang/Object;',
    ],
    ['fetchStartJsi', '(ILjava/lang/String;Ljava/lang/String;Ljava/lang/Object;Ljava/lang/String;)V'],
    ['logJs', '(ILjava/lang/String;)V'],
    ['setScreenGroup', '(Ljava/lang/String;)V'],
    ['saveLocale', '(Ljava/lang/String;)V'],
    ['loadChunk', '(Ljava/lang/String;)[B'],
    ['wakeMain', '()V'],
    ['rootWindowOrigin', '()[F'],
  ],
} as const;

// Each group is one contiguous write. Words preserve the low 32 bits, small
// integers widen losslessly, and IDs and double bit patterns are low word first.
export type Write =
  | { ints: string[] }
  | { colors: string }
  | { floats: string[] }
  | { quad: string }
  | { id: string }
  | { nodeId: string }
  | { doubles: string[] }
  | { strings: string[] }
  | { slice: string }
  | { runs: string; header: Write[]; each: Write[] }
  | { optional: string; some: Write[] };

export type Operation = {
  code: number;
  name: string;
  args: string;
  // Preserve the bridge's original in-place lane writes for small operations.
  inline?: true;
  direct?: true;
  copies?: Record<string, string>;
  writes: Write[];
};

const word = (field: string) => field + ' as i32';
const small = (field: string) => field + '.into()';

// The first argument is always the target view (parent for tree edits).
export const operations: Operation[] = [
  {
    code: 1,
    name: 'create_view',
    inline: true,
    args: 'kind: HostNodeKind, custom_type: u32',
    writes: [{ ints: [word('kind'), word('custom_type')] }],
  },
  { code: 2, name: 'release_view', inline: true, args: '', writes: [] },
  {
    code: 3,
    name: 'insert_child',
    inline: true,
    args: 'child: AndroidViewId, index: u32',
    writes: [{ id: 'child' }, { ints: [word('index')] }],
  },
  { code: 4, name: 'remove_child', inline: true, args: 'child: AndroidViewId', writes: [{ id: 'child' }] },
  {
    code: 5,
    name: 'set_frame',
    inline: true,
    args: 'x: f32, y: f32, w: f32, h: f32',
    writes: [{ floats: ['x', 'y', 'w', 'h'] }],
  },
  {
    code: 6,
    name: 'apply_paint',
    direct: true,
    args: '',
    writes: [],
  },
  {
    code: 7,
    name: 'set_transform',
    inline: true,
    args: 't: &Transform2D, ox: f32, oy: f32',
    writes: [{ floats: ['t.a', 't.b', 't.c', 't.d', 't.tx', 't.ty', 'ox', 'oy'] }],
  },
  {
    code: 8,
    name: 'set_text',
    args: 't: &ResolvedTextRuns',
    writes: [
      {
        runs: 't.runs',
        header: [
          {
            ints: [
              'i32::from(t.max_lines)',
              small('t.text_align'),
              small('t.text_overflow'),
              small('t.direction'),
              // Bits 0 to 3: text-transform. Bit 4: unbroken lines.
              small('(t.text_transform | (u8::from(t.unbroken) << 4))'),
            ],
          },
          { quad: 't.insets' },
        ],
        each: [
          {
            ints: [
              word('run.argb'),
              small('run.weight'),
              // Bit 0 is italic. Bits 1 and 2 are `font-synthesis`. Bit 3: the letters join those of the run before.
              small('(run.italic | (run.synthesis << 1) | (u8::from(run.joins_previous) << 3))'),
              small('run.text_decoration'),
            ],
          },
          { floats: ['run.font_size', 'run.letter_spacing', 'run.line_height'] },
          { strings: ['run.text_str', 'run.font_family_str'] },
        ],
      },
    ],
  },
  {
    code: 9,
    name: 'set_image',
    args: 'image: &ResolvedImage',
    writes: [
      { ints: [small('image.object_fit')] },
      { floats: ['image.pos_x_pct', 'image.pos_x_px', 'image.pos_y_pct', 'image.pos_y_px'] },
      { quad: 'image.insets' },
      { strings: ['image.src_str'] },
    ],
  },
  {
    code: 10,
    name: 'set_control',
    args: 'p: &ControlPatch',
    writes: [
      {
        ints: [
          word('p.kind'),
          word('p.placeholder_argb'),
          small('p.checked'),
          small('p.disabled'),
          small('p.read_only'),
          small('p.secure'),
          small('p.multiline'),
        ],
      },
      { doubles: ['p.numeric_value', 'p.min', 'p.max', 'p.step'] },
      { strings: ['p.value_str', 'p.placeholder_str'] },
    ],
  },
  {
    code: 11,
    name: 'set_custom',
    args: 'p: &CustomPayload',
    writes: [
      { ints: [word('p.custom_type_id'), word('p.accent_argb')] },
      { slice: 'p.floats' },
      { strings: ['p.utf8_str'] },
    ],
  },
  {
    code: 12,
    name: 'set_sticky',
    args: 'sticky: Option<&StickyConstraint>',
    writes: [
      {
        optional: 'sticky',
        some: [
          { ints: [word('s.edge_mask')] },
          {
            floats: [
              's.inset_top',
              's.inset_right',
              's.inset_bottom',
              's.inset_left',
              's.flow_x',
              's.flow_y',
              's.flow_w',
              's.flow_h',
              's.limit_x',
              's.limit_y',
              's.limit_w',
              's.limit_h',
            ],
          },
        ],
      },
    ],
  },
  {
    code: 13,
    name: 'set_scroll_to',
    inline: true,
    args: 'x: f32, y: f32, animated: bool',
    writes: [{ ints: [small('animated')] }, { floats: ['x', 'y'] }],
  },
  {
    code: 14,
    name: 'set_list_config',
    inline: true,
    args: 'cfg: &ListConfig',
    writes: [
      { ints: [word('cfg.item_count'), small('cfg.horizontal'), word('cfg.flags')] },
      { floats: ['cfg.item_height', 'cfg.column_gap', 'cfg.row_gap'] },
    ],
  },
  {
    code: 15,
    name: 'list_scroll_to',
    inline: true,
    args: 'offset: f32, animated: bool',
    writes: [{ ints: [small('animated')] }, { floats: ['offset'] }],
  },
  {
    code: 16,
    name: 'set_handlers',
    inline: true,
    args: 'node_id: NodeId, mask: u32',
    writes: [{ nodeId: 'node_id' }, { ints: [word('mask')] }],
  },
  {
    code: 17,
    name: 'set_a11y',
    args: 'a: &ResolvedA11y',
    writes: [
      { ints: [small('a.role'), small('a.heading_level'), word('a.flags')] },
      { strings: ['a.label_str', 'a.value_str', 'a.test_id_str', 'a.hint_str'] },
    ],
  },
  { code: 18, name: 'set_focus', inline: true, args: 'change: FocusChange', writes: [{ ints: [small('(change as u8)')] }] },
  {
    code: 19,
    name: 'set_text_insets',
    inline: true,
    args: 'insets: [f32; 4], unbroken: bool',
    writes: [{ quad: 'insets' }, { ints: [small('unbroken')] }],
  },
  { code: 20, name: 'set_page_height', inline: true, args: 'height: f32', writes: [{ floats: ['height'] }] },
  {
    code: 21,
    name: 'set_scroll_handlers',
    inline: true,
    args: 'node_id: NodeId, mask: u32, interval: f32, paging: bool, events: bool',
    writes: [{ nodeId: 'node_id' }, { ints: [word('mask'), small('paging'), small('events')] }, { floats: ['interval'] }],
  },
];
