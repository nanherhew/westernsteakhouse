export const floorColumns = 6;
export const floorRows = 40;

export function floorPositions(tables) {
  const occupied = new Set();
  const positions = new Map();
  for (const table of tables) {
    if (!table.plan_column || !table.plan_row) continue;
    positions.set(table.id,{column:table.plan_column,row:table.plan_row});
    occupied.add((table.plan_row-1)*floorColumns+table.plan_column-1);
  }
  let next = 0;
  for (const table of tables) {
    if (positions.has(table.id)) continue;
    while (occupied.has(next)) next++;
    positions.set(table.id,{column:next%floorColumns+1,row:Math.floor(next/floorColumns)+1});
    next++;
  }
  return positions;
}
