// A font where each letter is 0.6em wide, ascent 0.8em, descent 0.2em: what the mock host measures.
import fs from 'fs';
const u16=(...v)=>Buffer.concat(v.map(x=>{const b=Buffer.alloc(2);b.writeUInt16BE(x&0xffff);return b}));
const u32=(...v)=>Buffer.concat(v.map(x=>{const b=Buffer.alloc(4);b.writeUInt32BE(x>>>0);return b}));
const glyph=Buffer.concat([u16(1,0,-200,600,800),u16(3),u16(0),Buffer.from([1,1,1,1]),u16(0,600,0,-600),u16(-200,0,1000,0)]);
const g=glyph.length%4?Buffer.concat([glyph,Buffer.alloc(4-glyph.length%4)]):glyph;
const cmap=Buffer.concat([u16(0,1),u16(3,1),u32(12),u16(4,32,0,4,4,1,0,0x7e,0xffff,0,0x20,0xffff),u16(0,1),u16(4,0),u16(0)]);
// segment 1 uses idRangeOffset into glyphIdArray of one repeated glyph: use format 12 with many groups instead
const groups=[];for(let c=0x20;c<0x7f;c++)groups.push(u32(c,c,c===0x20?2:1));
const c12=Buffer.concat([u16(12,0),u32(16+groups.length*12,0,groups.length),...groups]);
const cm=Buffer.concat([u16(0,1),u16(3,10),u32(12),c12]);
const name=u16(0,0,6);
const t={
 'OS/2':Buffer.concat([u16(4,600,400,5,0,0,0,0,0,0,0,0,0,0,0,0),Buffer.alloc(10),u32(1,0,0,0),Buffer.from('BAKE'),u16(0x40|0x80,0x20,0x7e,800,-200,0,800,200),u32(1,0),u16(500,700,0,0x20,1)]),
 cmap:cm, glyf:g,
 head:Buffer.concat([u32(0x10000,0x10000,0,0x5F0F3CF5),u16(3,1000),Buffer.alloc(16),u16(0,-200,600,800,0,8,2,0,0)]),
 hhea:Buffer.concat([u32(0x10000),u16(800,-200,0,600,0,0,600,1,0,0,0,0,0,0,0,3)]),
 hmtx:u16(600,0,600,0,600,0),
 loca:u16(0,0,g.length/2,g.length/2), maxp:Buffer.concat([u32(0x10000),u16(3,4,1,0,0,2,0,0,0,0,0,0,0,0)]),
 name, post:Buffer.concat([u32(0x30000,0),u16(0,0),u32(0,0,0,0,0)]),
};
const sum=b=>{let s=0;const p=Buffer.concat([b,Buffer.alloc((4-b.length%4)%4)]);for(let i=0;i<p.length;i+=4)s=(s+p.readUInt32BE(i))>>>0;return s};
const keys=Object.keys(t).sort();let off=12+16*keys.length;const dir=[],body=[];
for(const k of keys){const b=t[k];dir.push(Buffer.from(k),u32(sum(b),off,b.length));const p=Buffer.concat([b,Buffer.alloc((4-b.length%4)%4)]);body.push(p);off+=p.length}
fs.writeFileSync('font.ttf',Buffer.concat([u32(0x10000),u16(keys.length,128,3,keys.length*16-128),...dir,...body]));
