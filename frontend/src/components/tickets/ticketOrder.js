const time = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
export const needsRework = row => row.status==='IN_PROGRESS' && (row.needs_rework===true || row.needs_rework===1);
export function compareWorkTickets(a,b) {
  return Number(needsRework(b))-Number(needsRework(a))
    || (needsRework(a)&&needsRework(b)?time(b.rework_requested_at)-time(a.rework_requested_at):0)
    || time(b.created_at)-time(a.created_at) || b.id-a.id;
}
