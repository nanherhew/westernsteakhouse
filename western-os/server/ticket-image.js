import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {renderAsync} from '@resvg/resvg-js';

const require=createRequire(import.meta.url);
const logo=readFileSync(new URL('../../assets/logo-western.png',import.meta.url)).toString('base64');
const fontFiles=['DejaVuSansMono.ttf','DejaVuSansMono-Bold.ttf']
  .map(name=>require.resolve('dejavu-fonts-ttf/ttf/'+name));
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// Render the logo and the existing receipt together: one Point action per part.
// Fixed character positions preserve the receipt's quantity and price columns.
export function ticketSvg(content) {
  if(typeof content!=='string'||content.length>16384) throw new Error('Ticket demasiado largo.');
  let y=196;
  const rows=[];
  for(const line of content.split('{br}')) {
    const large=line.includes('{w}');
    const bold=line.includes('{b}');
    const centered=line.includes('{center}');
    const width=large?16:32;
    const cell=large?22.5:11.25;
    const size=large?37:18.5;
    let chars=[...line.replace(/\{\/?(?:b|w|s|left|center)\}/g,'')];
    do {
      let end=Math.min(width,chars.length);
      if(chars.length>width) {
        const space=chars.slice(0,width+1).lastIndexOf(' ');
        if(space>0) end=space;
      }
      const row=chars.slice(0,end);
      chars=chars.slice(end+(chars.length>width&&chars[end]===' '?1:0));
      y+=large?44:25;
      const left=centered?(384-row.length*cell)/2:12;
      rows.push('<g font-size="'+size+'" font-weight="'+(bold?'bold':'normal')+'">'+row.map((c,i)=>
        '<text x="'+(left+i*cell)+'" y="'+y+'">'+escape(c)+'</text>').join('')+'</g>');
    } while(chars.length);
  }
  if(y>16000) throw new Error('Ticket demasiado alto.');
  return '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="384" height="'+(y+20)+'">'+
    '<rect width="100%" height="100%" fill="white"/>'+
    '<defs><filter id="ink" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter></defs>'+
    '<image x="92" y="8" width="200" height="180" filter="url(#ink)" xlink:href="data:image/png;base64,'+logo+'"/>'+
    '<g font-family="DejaVu Sans Mono" fill="black" xml:space="preserve">'+rows.join('')+'</g></svg>';
}

export async function ticketImage(content) {
  const image=await renderAsync(ticketSvg(content),{font:{loadSystemFonts:false,fontFiles}});
  const png=image.asPng();
  if(png.length>750000) throw new Error('La imagen del ticket supera el límite de impresión.');
  return png.toString('base64');
}
