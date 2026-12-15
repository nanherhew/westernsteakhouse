export const maxDiners = 50;
export const dinerLabel = number => number == null ? 'Para compartir' : 'Cliente '+number;

export function groupOrderItems(items) {
  return [...Map.groupBy(items,item=>item.diner_number??null)]
    .sort(([left],[right])=>(left??Infinity)-(right??Infinity));
}
