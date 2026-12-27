import {z} from 'zod';
export const ticketDefaults={heading:'WESTERN STEAK HOUSE',message:'',show_contact:true,show_notes:true};
export const ticketSchema=z.object({heading:z.string().trim().min(1).max(60),message:z.string().trim().max(180),show_contact:z.boolean(),show_notes:z.boolean()});
export function ticketSettings(db,branch){
  const row=db.prepare("SELECT value FROM settings WHERE branch_id=? AND key='ticket'").get(branch);
  return row?ticketSchema.parse(JSON.parse(row.value)):ticketDefaults;
}
