import { button,esc,field,formMarkup,money,showDialog,submit } from './ui.js';

export function receiptDialog(ctx,review) {
  const content=showDialog('Leer ticket',formMarkup(
    '<p class="full">Fotografía el ticket o selecciona una imagen. Revisa el texto y las partidas antes de confirmar una compra.</p>'+
    '<label class="field full"><span>Imagen PNG o JPEG</span><input name="receipt" type="file" accept="image/jpeg,image/png" capture="environment" required></label>'+
    '<canvas class="receipt-canvas full" aria-label="Vista previa del ticket" hidden></canvas>'+
    '<div class="tools full">'+button('Girar 90°','data-rotate')+'</div>'+
    field('crop','Recorte de bordes (%)',0,{type:'range',min:0,max:30,step:1})+
    field('contrast','Contraste (%)',100,{type:'range',min:70,max:200,step:5}),
  'Extraer texto')+'<div data-ocr-result></div>');
  const form=content.querySelector('form');
  const canvas=content.querySelector('canvas');
  const context=canvas.getContext('2d');
  let source,turn=0,epoch=0;
  function draw(){
    if(!source)return;
    const cut=Number(form.elements.crop.value)/100;
    const length=1-2*cut;
    const w=source.width*length;
    const h=source.height*length;
    const scale=Math.min(1,1600/Math.max(w,h));
    canvas.width=Math.max(1,Math.round((turn%2?h:w)*scale));
    canvas.height=Math.max(1,Math.round((turn%2?w:h)*scale));
    context.fillStyle='#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.save();
    context.translate(canvas.width/2,canvas.height/2);
    context.rotate(turn*Math.PI/2);
    context.filter='contrast('+Number(form.elements.contrast.value)+'%)';
    context.drawImage(source,source.width*cut,source.height*cut,w,h,-w*scale/2,-h*scale/2,w*scale,h*scale);
    context.restore();
    canvas.hidden=false;
  }
  form.elements.receipt.onchange=async event=>{
    const version=++epoch;
    form.querySelector('.form-error').textContent='';
    source?.close();
    source=null;
    canvas.hidden=true;
    content.querySelector('[data-ocr-result]').replaceChildren();
    turn=0;
    const image=event.target.files?.[0];
    if(!image)return;
    if(image.size>15*1024*1024){
      form.querySelector('.form-error').textContent='Selecciona un archivo de hasta 15 MB.';
      return;
    }
    try{
      const bitmap=await createImageBitmap(image);
      if(version!==epoch){bitmap.close();return;}
      source=bitmap;
      draw();
    }catch{form.querySelector('.form-error').textContent='No se pudo abrir la fotografía.';}
  };
  content.querySelector('[data-rotate]').onclick=()=>{turn=(turn+1)%4;draw();};
  form.elements.crop.oninput=draw;
  form.elements.contrast.oninput=draw;
  content.closest('dialog').addEventListener('close',()=>{epoch+=1;source?.close();},{once:true});
  submit(form,()=>{
    if(!source)throw new Error('Selecciona una fotografía que se pueda abrir.');
    return ctx.api('/purchases/ocr',{method:'POST',data:{image:canvas.toDataURL('image/jpeg',.82).split(',')[1]}});
  },result=>{
    const host=content.querySelector('[data-ocr-result]');
    host.innerHTML='<p>'+((result.confidence<75)?'La lectura tiene baja confianza. Revisa cada valor o usa la captura manual.':'Revisa los valores sugeridos en el ticket.')+'</p>'+
      (result.total_cents===null?'':'<p>Total detectado '+money(result.total_cents)+'</p>')+
      field('read','Texto detectado',result.text,{type:'textarea',full:true})+
      (result.matches.length?'<ul>'+result.matches.map(item=>'<li>'+esc(item.name)+' · '+money(item.price_cents)+'</li>').join('')+'</ul>':'')+
      button('Revisar compra','data-review','primary');
    host.querySelector('[data-review]').onclick=()=>Promise.resolve(review(result)).catch(error=>{form.querySelector('.form-error').textContent=error.message;}).finally(()=>{epoch+=1;source?.close();source=null;});
  });
}
