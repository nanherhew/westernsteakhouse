const types = new Map([
  ['alitas',{ label:'Piezas',unit:'piezas',pattern:/^\d+\s*(?:piezas?|pzas?|pz)$/i }],
  ['boneless',{ label:'Gramos',unit:'g',pattern:/^\d+\s*(?:g|gr|kg)$/i }]
]);

export const wingType = name => types.get(name?.trim().toLowerCase());

export function wingVariant(type,variant) {
  const [portion,sauce,...extra] = variant.name.split(/\s*·\s*/);
  return type?.pattern.test(portion) && sauce && !extra.length ? { ...variant,portion,sauce } : null;
}

export function wingSelectionKey(options) {
  if (!options) return '';
  const ids = [...new Set(options.sauce_variant_ids)].sort((a,b)=>a-b);
  return JSON.stringify([options.amount_cents??null,options.serving_quantity??null,ids]);
}
