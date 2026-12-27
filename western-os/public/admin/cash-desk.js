import { $,button,esc,field,formMarkup,labelState,metric,money,notify,panel,parsed,showDialog,submit,table } from './ui.js';

const methodChoices = [['cash','Efectivo'],['card','Tarjeta'],['transfer','Transferencia']];
const reasonLabels = {
  not_delivered:'Falta confirmar la entrega.', unpaid:'Saldo pendiente de verificación.',
  late:'Capturado a partir de las 10:30 p. m.',
  web_pending:'Solicitud en línea pendiente de aceptar.',
  method_missing:'Falta confirmar el método de pago.',
  overpaid:'El cobro registrado supera el total. Revisa los pagos del pedido.'
};

export async function cashDesk(ctx) {
  const reviewPath = '/cash-sessions/order-review';
  const dialog = $('#dialog');
  let orderChanged = false;
  function reloadOrders() {
    if (orderChanged && ctx.active()) void ctx.reload();
  }

  async function cashBox(promptReview=true) {
    const [sessions,reviews] = await Promise.all([ctx.api('/cash-sessions'),ctx.api(reviewPath)]);
    if (promptReview && reviews.some(row=>!row.deferred)) return reviewOrders(reviews,false);
    const active = sessions.find(row=>!row.closed_at);
    const previous = sessions.filter(row=>row.closed_at && !row.regularization_day);
    const regularizations = sessions.filter(row=>row.regularization_day);
    const host = showDialog('Caja',panel(active?'Caja abierta':'Caja cerrada',active?
      '<div class="result-grid">'+metric('Fondo',money(active.opening_cents))+metric('Efectivo esperado',money(active.expected_cents))+'</div>':
      '<p>Abre caja antes de registrar pagos.</p>')+
      '<div class="tools">'+(active?button('Corte de caja','data-drawer','primary'):button('Abrir caja','data-drawer','primary'))+
      (reviews.length?button('Revisar cierres ('+reviews.length+')','data-review'):'')+'</div>'+
      panel('Cortes anteriores',table(['Fecha','Esperado','Contado','Diferencia'],previous.map(row=>[
        esc(row.closed_at.slice(0,16)),money(row.expected_cents),money(row.counted_cents),money(row.difference_cents)
      ]),'Aún no hay cortes'))+
      (regularizations.length?panel('Regularizaciones de pedidos',table(['Fecha de cobro','Efectivo','Tarjeta','Transferencia'],regularizations.map(row=>[
        esc(row.regularization_day),...methodChoices.map(([method])=>money(row.methods.find(entry=>entry.method===method)?.sales_cents??0))
      ]))):''));
    host.querySelector('[data-drawer]').onclick=()=>editDrawer(active);
    const reviewButton = host.querySelector('[data-review]');
    if (reviewButton) reviewButton.onclick=()=>reviewOrders(reviews,true);
  }

  function editDrawer(active) {
    const title = active?'Cerrar caja':'Abrir caja';
    const amount = active?'counted_cents':'opening_cents';
    const fields = field(amount,active?'Efectivo contado (MXN)':'Fondo inicial (MXN)',0,{ type:'number',step:.01,min:0,required:true })+
      (active?field('notes','Observaciones','',{type:'textarea',full:true}):'');
    const host = showDialog(title,formMarkup(fields,title)+button('Volver a Caja','data-back'));
    host.querySelector('[data-back]').onclick=()=>cashBox(false).catch(showError);
    submit(host.querySelector('form'),form=>ctx.api(active?'/cash-sessions/'+active.id+'/close':'/cash-sessions',{
      method:'POST',data:parsed(form,{cash:[amount]})
    }),async()=>{
      notify(active?'Corte de caja guardado':'Caja abierta');
      await cashBox(!active);
    });
  }

  function showError(error) {
    showDialog('No se completó la acción','<p>'+esc(error.message)+'</p>');
  }

  function reviewOrders(reviews,includeDeferred) {
    const visible = reviews.filter(row=>includeDeferred || !row.deferred);
    const rowMarkup = row => {
      const closable = row.due>=0 && row.state!=='pending';
      const details = esc(row.day+' · '+row.time+' · '+(row.table_name||labelState(row.channel))+' · '+labelState(row.state));
      const canLeave = !row.deferred;
      const choices = closable && row.due>0?field('method','Método de pago','',{list:[['','Selecciona el método'],...methodChoices],required:true})+
        field('paid_on','Fecha del cobro','',{type:'date',min:row.day,max:row.today,required:true}):'';
      const closeLabel = row.due>0?'Cerrar y registrar '+money(row.due):'Cerrar pedido';
      const confirm = closable?'<button class="btn primary" type="submit">'+esc(closeLabel)+'</button>':'';
      const leave = canLeave?button('Dejar abierto','data-leave'):'';
      return '<section class="panel" aria-label="Pedido #'+row.id+'"><h2>Pedido #'+row.id+'</h2><p>'+details+'</p><p>'+
        esc([...row.reasons.map(reason=>reasonLabels[reason]),...(row.deferred?['Se dejó abierto hoy.']:[])].join(' '))+'</p>'+
        '<form class="form" data-review-order="'+row.id+'">'+choices+(closable?'<label class="full"><input type="checkbox" name="confirmed" required> Confirmo que se entregó y se recibió el pago completo.</label>':'<p>Revísalo desde Ventas. No se registrará ningún pago.</p>')+'<p class="form-error" role="alert"></p>'+
        '<div class="tools">'+confirm+leave+'</div></form></section>';
    };
    const host = showDialog('Revisar pedidos de días anteriores',
      '<p>Confirma cuáles puedes cerrar. Si todavía están atendiendo el pedido, puedes dejarlo abierto.</p>'+
      '<div class="tools">'+button('Volver a Caja','data-back')+button('Actualizar revisión','data-refresh-review')+'</div>'+
      (visible.map(rowMarkup).join('')||'<p>Ya revisaste los pedidos pendientes.</p>'));
    host.querySelector('[data-back]').onclick=()=>cashBox(false).catch(showError);
    host.querySelector('[data-refresh-review]').onclick=()=>ctx.api(reviewPath).then(rows=>reviewOrders(rows,includeDeferred)).catch(showError);

    async function decide(row,decision,method,paid_on) {
      await ctx.api(reviewPath+'/'+row.id,{method:'PATCH',data:{
        decision,method,paid_on,confirmed:decision==='close',version:row.version,expected_due_cents:row.due
      }});
      if (decision==='close' && !orderChanged) {
        orderChanged = true;
        dialog.addEventListener('close',reloadOrders,{once:true});
      }
      notify(decision==='close'?'Pedido cerrado':'El pedido sigue abierto');
      const rows = await ctx.api(reviewPath);
      if (!rows.some(item=>includeDeferred || !item.deferred)) return cashBox(false);
      reviewOrders(rows,includeDeferred);
    }

    for (const row of visible) {
      const form = host.querySelector('[data-review-order="'+row.id+'"]');
      const leave = form.querySelector('[data-leave]');
      const confirm = form.querySelector('[type="submit"]');
      if (confirm) submit(form,control=>decide(row,'close',control.elements.method?.value || undefined,control.elements.paid_on?.value || undefined));
      if (leave) leave.onclick=async()=>{
        const error = form.querySelector('.form-error');
        error.textContent='';
        leave.disabled=true;
        if (confirm) confirm.disabled=true;
        try { await decide(row,'leave-open'); }
        catch (failure) { error.textContent=failure.message; }
        finally {
          leave.disabled=false;
          if (confirm) confirm.disabled=false;
        }
      };
    }
  }

  await cashBox();
}
