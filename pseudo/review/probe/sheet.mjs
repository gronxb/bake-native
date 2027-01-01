// The sheet both sides read. T is a Text, V is a View. WEB has the defaults the native engine gives by itself.
const P = {
  1: 'content:"- "', 2: 'content:"*"', e: 'content:""', x: 'content:attr(data-x)', p: 'content:"#";position:absolute;left:0;top:0', d: 'content:"";position:absolute;left:0;bottom:0;width:20px;height:2px',
  b: 'content:"Bl";display:block', n: 'content:"N";display:none', i: 'content:"i";display:inline-block;width:12px', s: 'content:"";display:inline-block;width:8px;height:8px', h: 'content:"h";visibility:hidden', u: 'content:"up ";text-transform:uppercase', c: 'content:"req";color:#f00',
};
export const PSEUDO = Object.keys(P);
export const SHEET = `.T,.V{font-size:10px;line-height:20px}:where(.T){white-space:pre-wrap}.w{width:200px}.nw{width:61px}.el{width:61px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.up{text-transform:uppercase}.ca{text-transform:capitalize}.fx{display:flex}.fr{display:flex;flex-direction:row;gap:4px}.gr{display:grid}.if{display:inline-flex}.ib{display:inline-block}.ab{position:absolute;left:30px;top:200px}.re{position:relative}.pd{padding:4px}.hi{visibility:hidden}.cl{width:61px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1}.no{white-space:normal}.row{flex-direction:row}.start{align-items:flex-start}
${Object.entries(P).map(([k, v]) => `.b${k}::before{${v}}.a${k}::after{${v}}`).join('')}
.on .ob::before{content:"+ "}.on .oa::after{content:"!"}.ce::after{content:"*"}.on .ce::after{content:""}.cs::after{content:"1"}.on .cs::after{content:"2"}.first:first-child::before{content:"1st "}.hv:hover::after{content:"H"}.ac:active::after{content:"A"}.hg::after{content:"G"}.hg:hover::after{display:none}
`;
export const WEB = `*{scrollbar-width:none}body{margin:0;font-family:"Liberation Mono"}#root{display:flex;flex-direction:column;width:384px;position:relative}:where(.V){display:flex;flex-direction:column;box-sizing:border-box}:where(.T){display:block;box-sizing:border-box}:where(.T .T){display:inline;box-sizing:content-box;white-space:inherit}`;
