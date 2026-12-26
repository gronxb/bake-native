// What a declaration on html, body or #root changes: input for list.mjs (Chromium) and zz_page_root_list.rs (core).
import { writeFileSync } from 'node:fs';
const D = `display: flex
display: grid
display: inline-block
display: inline-flex
display: contents
display: none
flex-direction: row
flex-direction: column-reverse
flex-wrap: wrap
justify-content: center
align-items: center
align-content: center
justify-items: center
gap: 10px
grid-template-columns: 1fr 1fr
height: 100px
height: 50%
height: 100%
min-height: 120px
min-height: 100%
max-height: 60px
width: 150px
width: 50%
min-width: 400px
max-width: 150px
aspect-ratio: 2
flex: 1
flex-shrink: 0
align-self: center
order: 1
margin: 12px
margin: 0 auto
padding: 12px
padding-top: env(safe-area-inset-top)
box-sizing: border-box
border: 4px solid red
border-radius: 40px
outline: 4px solid red
box-shadow: 0 0 10px 5px blue
background-color: #ff0000
background-image: linear-gradient(90deg, red, blue)
background-clip: padding-box
position: relative
position: absolute
position: fixed
position: sticky
position: relative; top: 15px
position: absolute; inset: 0
position: fixed; inset: 0
z-index: 1
isolation: isolate
overflow: hidden
overflow: auto
overflow: scroll
overflow: clip
overflow-x: hidden
overflow-y: hidden
overflow-y: scroll
opacity: 0.5
visibility: hidden
transform: translateX(20px)
transform: scale(0.5)
translate: 20px 0
rotate: 10deg
scale: 0.5
transform-origin: 0 0
will-change: transform
clip-path: inset(20px)
filter: none
backdrop-filter: blur(4px)
color: #0000ff
font-size: 24px
font-weight: 700
font-style: italic
font-family: monospace
line-height: 2
letter-spacing: 3px
text-align: center
text-align: right
text-transform: uppercase
text-decoration: underline
text-shadow: 2px 2px red
text-indent: 20px
text-overflow: ellipsis
white-space: nowrap
word-break: break-all
overflow-wrap: anywhere
text-wrap: balance
font-variant-numeric: tabular-nums
direction: rtl
color-scheme: dark
pointer-events: none
cursor: pointer
touch-action: none
overscroll-behavior: none
scroll-behavior: smooth
scrollbar-width: none
scrollbar-gutter: stable
user-select: none
-webkit-font-smoothing: antialiased
-webkit-tap-highlight-color: transparent
-webkit-text-size-adjust: 100%
accent-color: red
contain: content
container-type: inline-size
container-type: size
animation: zz 1s linear -0.5s paused both
transition: all 1s`.split('\n');
const fill = 'html, body, #root { height: 100%; margin: 0 } #root { display: flex; flex-direction: column }';
const pages = {
  plain: 'body { margin: 0 }',
  filled: fill,
  // The declaration has more to act on: a page that is a flex column with its own space.
  flexes: 'html, body, #root { height: 100%; margin: 0; display: flex; flex-direction: column }',
  // Little content, so what html, body and #root paint or leave free shows.
  room: 'body { margin: 0 } .first { margin-right: 100px } .busy { display: none !important }',
  roomfilled: fill + ' .first { margin-right: 100px } .busy { display: none !important }',
  tall: 'body { margin: 0 } .tall { height: 400px; flex-shrink: 0 }',
};
const all = [];
for (const [page, base] of Object.entries(pages)) for (const el of ['html', 'body', '#root']) for (const decl of D) all.push({ page, base, el, decl });
writeFileSync(new URL('list-in.json', import.meta.url), JSON.stringify({ pages, all }));
console.log(all.length);
