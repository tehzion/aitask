import type { BillingRow } from './billingReports';

export const header=['Cycle ID','Company','Service start','Invoice no','Invoice date','Due date','Gross MYR','Received MYR'];
export const template=(rows:BillingRow[])=>[header,...rows.map(r=>[r.cycleId,r.clientName,r.periodStart,r.review?.invoice_no||'',r.review?.issued_on||'',r.dueDate||'',(r.gross/100).toFixed(2),(r.received/100).toFixed(2)])];
const normalized=(s:string)=>s.trim().toLowerCase();
function excelDate(v='') {
  if (/^\d{5}$/.test(v)) return new Date((Number(v)-25569)*86400000).toISOString().slice(0,10);
  return /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v) ? v : '';
}
const minor=(s='')=>/^\d+(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):NaN;

export function preview(data:string[][],rows:BillingRow[],today:string) {
  if (data.length<2 || data[0].length!==header.length || header.some((v,i)=>data[0][i]!==v)) throw Error();
  const lines=data.slice(1).flatMap((line,i)=>line.length?[{line,index:i+2}]:[]);
  if(!lines.length) throw Error();
  const byId=new Map(rows.map(r=>[r.cycleId,r]));
  const existing=new Map<string,Set<string>>();
  for(const row of rows){
    if(!row.review) continue;
    const key=normalized(row.review.invoice_no);
    const matches=existing.get(key) || new Set<string>();
    existing.set(key,matches.add(row.cycleId));
  }
  const counts=new Map<string,number>();
  for (const {line:[id,,,number]} of lines) {
    for(const key of ['id:'+id,'no:'+normalized(number||'')]) counts.set(key,(counts.get(key)||0)+1);
  }
  return lines.map(({line:[id,company,start,no='',issued,due,gross,paid,...extra],index})=>{
    const row=byId.get(id);
    const invoice=normalized(no);
    const date=excelDate(issued);
    const end=excelDate(due);
    const issues:string[]=[];
    const matches=!!row && !extra.length && row.clientName.trim()===company && row.periodStart===excelDate(start);
    if (!matches) issues.push('Check company and service month');
    if ((counts.get('id:'+id)||0)>1) issues.push('Repeated month ID');
    if (!invoice || no.length>100) issues.push('Check invoice number');
    else if ((counts.get('no:'+invoice)||0)>1 || Array.from(existing.get(invoice)||[]).some(other=>other!==id)) issues.push('Duplicate invoice number');
    if (!date || !end || date>today || end<date) issues.push('Check invoice dates');
    if (row && (row.gross!==minor(gross) || row.received!==minor(paid))) issues.push('Amounts differ');
    if (row?.review && (invoice!==normalized(row.review.invoice_no) || date!==row.review.issued_on || end!==row.dueDate)) issues.push('Existing invoice differs');
    return {index,row:matches?row:undefined,company,start,no,date,end,gross,paid,issues};
  });
}
