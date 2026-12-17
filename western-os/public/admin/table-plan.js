import { floorColumns,floorPositions,floorRows } from '../table-floor.js';
import { button,dialogForm,esc,field,parsed } from './ui.js';

const areaKey=area=>area.replace(/[A-Z]/g,letter=>letter.toLowerCase());
export const tableAreas = tables => [...new Map(tables.map(table=>[areaKey(table.area),table.area])).values()];
export const tablesInArea = (tables,area) => tables.filter(table=>areaKey(table.area)===areaKey(area));
const cell = ({column,row}) => 'grid-column:'+column+';grid-row:'+row;

export function orderTablePlan(tables) {
  const positions=floorPositions(tables);
  return '<div class="table-plan">'+tables.map(table=>
    '<button type="button" class="plan-table'+(table.order_id?' occupied':'')+'" style="'+cell(positions.get(table.id))+
    '" data-pick-table="'+table.id+'"'+(table.order_id?' disabled':'')+'><strong>'+esc(table.name)+'</strong><small>'+
    (table.order_id?'Ocupada':table.seats+' lugares')+'</small></button>').join('')+'</div>';
}

export function editTablePlan(ctx,tables,row={}) {
  const positionField=(name,label,value,max)=>field(name,label,value,{type:'number',min:1,max,step:1});
  const form=dialogForm(row.id?'Editar mesa':'Nueva mesa',
    field('name','Nombre',row.name,{required:true})+field('area','Área',row.area,{required:true})+
    field('seats','Capacidad',row.seats,{type:'number',min:1,max:100,step:1,required:true})+
    '<fieldset class="full table-layout-editor"><legend>Posición en el plano</legend><p class="form-help">Toca un espacio libre o escribe su columna y fila.</p>'+
    '<div class="form-grid">'+positionField('plan_column','Columna',row.plan_column,floorColumns)+
    positionField('plan_row','Fila',row.plan_row,floorRows)+'</div>'+
    '<div data-editor-grid></div>'+button('Posición automática','data-auto-position')+'</fieldset>',
    element=>{
      const payload=parsed(element,{number:['seats','plan_column','plan_row'],nullable:['plan_column','plan_row']});
      return ctx.api('/tables'+(row.id?'/'+row.id:''),{method:row.id?'PATCH':'POST',
        data:{...payload,version:row.version}});
    },ctx.reload);
  const grid=form.querySelector('[data-editor-grid]');
  const {area,plan_column:column,plan_row:positionRow}=form.elements;
  function draw() {
    const others=tablesInArea(tables,area.value.trim()).filter(table=>table.id!==row.id);
    const positions=floorPositions(others);
    const occupied=new Map(others.map(table=>{
      const position=positions.get(table.id);
      return [position.column+':'+position.row,table];
    }));
    const selected={column:Number(column.value),row:Number(positionRow.value)};
    const maxRow=Math.min(floorRows,Math.max(3,selected.row,...[...positions.values()].map(p=>p.row+1)));
    grid.innerHTML='<div class="table-plan table-plan-editor">'+Array.from({length:maxRow*floorColumns},(_,index)=>{
      const position={column:index%floorColumns+1,row:Math.floor(index/floorColumns)+1};
      const other=occupied.get(position.column+':'+position.row);
      const picked=position.column===selected.column&&position.row===selected.row;
      return '<button type="button" class="plan-cell'+(picked?' selected':'')+'" data-cell="'+position.column+':'+position.row+
        '" aria-label="Columna '+position.column+', fila '+position.row+(other?' · '+esc(other.name):'')+
        '" aria-pressed="'+picked+'"'+(other&&!picked?' disabled':'')+'>'+esc(picked?'Aquí':other?.name??'')+'</button>';
    }).join('')+'</div>';
  }
  grid.onclick=event=>{
    const cell=event.target.closest('[data-cell]');
    if (!cell) return;
    [column.value,positionRow.value]=cell.dataset.cell.split(':');
    draw();
    grid.querySelector('[aria-pressed=true]')?.focus();
  };
  for (const control of [area,column,positionRow]) control.addEventListener('input',draw);
  form.querySelector('[data-auto-position]').onclick=()=>{column.value='';positionRow.value='';draw();};
  draw();
}
