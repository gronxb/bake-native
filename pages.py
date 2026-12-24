#!/usr/bin/env python3
"""pages.py <folder>: one page per row and variant: <row>-box, <row>-fixed, and both with -cover (viewport-fit=cover)."""
import pathlib, sys
L, D, P = '#ffe680', '#004020', 'linear-gradient(#ffb0ff, #ffb0ff)'  # light yellow, dark green, pink picture
Q = 'linear-gradient(#400040, #400040)'  # dark purple picture
C = f'background-color:{D}'
one = lambda s, inside='': f'<div class="fill" style="{s}">{inside}</div>'
ROWS = {  # body's style, boxes, what the sentence of #736 says
 '0-none':        ('', '', 'white'),
 '0-body':        (C, '', 'dark green'),
 '1-light-dark':  (f'background-color:{L}', one(C), 'dark green'),
 '1-dark-light':  (C, one(f'background-color:{L}'), 'light yellow'),
 '2-light-dark':  ('', one(f'background-color:{L}', f'<div class="in" style="{C}"></div>'), 'dark green'),
 '2-dark-light':  ('', one(C, f'<div class="in" style="background-color:{L}"></div>'), 'light yellow'),
 '3-alpha200':    ('', one('background-color:rgba(0,64,32,.784)'), 'white'),
 '3-alpha140':    ('', one('background-color:rgba(0,64,32,.549)'), 'white'),
 '4-alpha64':     ('', one('background-color:rgba(255,0,0,.25)') + one(C), 'white'),
 '5-opacity50':   ('', one(C + ';opacity:.5'), 'white'),
 '6-picture':     ('', one(f'{C};background-image:{P}'), 'white'),
 '7-picture-box': ('', one(f'background-image:{P}') + one(C), 'white'),
  # 13: also to read in a dark system. 14: the picture on body itself.
 '13-light-picture': ('', one(f'background-image:{P}'), 'white'),
 '13-dark-picture':  ('', one(f'background-image:{Q}'), 'white'),
 '14-light-picture': (f'{C};background-image:{P}', '', 'dark green'),
 '14-dark-picture':  (f'background-color:{L};background-image:{Q}', '', 'light yellow'),
}
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); names = []
for row, (body, boxes, says) in ROWS.items():
    for kind, place in (('box', 'position:absolute;top:0;left:0;width:100%;height:300vh'), ('fixed', 'position:fixed;inset:0')):
        if not boxes and kind == 'fixed': continue
        for cover in ('', '-cover'):
            name = f'{row}-{kind}{cover}'; fit = ', viewport-fit=cover' if cover else ''
            (out / f'{name}.html').write_text(f'''<!doctype html><html lang="en"><meta charset="utf-8"><title>{name}</title>
<meta name="viewport" content="width=device-width, initial-scale=1{fit}">
<style>body{{margin:0;height:300vh;position:relative;{body}}}.fill{{{place}}}.in{{width:100%;height:100%}}</style>
<body>{boxes}<script>addEventListener('load',()=>setTimeout(()=>scrollTo(0,+(location.search.slice(1)||0)),300))</script></body></html>
''')
            if not cover: names.append((name, says))
(out / 'list.txt').write_text(''.join(f'{n}\t{s}\n' for n, s in names)); print(len(names), 'pages, each also with -cover')
