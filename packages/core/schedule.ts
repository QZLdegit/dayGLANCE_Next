import type {Deadline} from './model.ts';

export function deadlineTime(due:Deadline):number {
  if (!due || due.precision==='unknown') return Infinity;
  if (due.precision==='minute') return Date.parse(due.value);
  // Find the first instant after the named calendar day in its semantic zone.
  const format=new Intl.DateTimeFormat('sv-SE',{timeZone:due.zone,year:'numeric',month:'2-digit',day:'2-digit'});
  let low=Date.parse(due.value)-36*3600000, high=low+96*3600000;
  while(high-low>1){const mid=Math.floor((low+high)/2);if(format.format(mid)<=due.value)low=mid;else high=mid;}
  return high;
}
export function priority(data:{due:Deadline;importance:string}, now=Date.now()) {
  const end=deadlineTime(data.due);
  return {end,overdue:end<=now,group:(data.importance==='important'?0:2)+(end-now<=48*3600000?0:1)};
}
