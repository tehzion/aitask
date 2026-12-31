import { receiptSet } from './reconciliation';
import type { BillingRow } from './billingReports';

const original=['Cycle ID','Company','Service start','Invoice no','Invoice date','Due date','Gross MYR','Received MYR'];
export const header=[...original,'New receipt MYR','Payment date','Reference','Credit MYR','Credit reason'];
export const template=(rows:BillingRow[])=>[header,...rows.map(r=>[r.cycleId,r.clientName,r.periodStart,r.review?.invoice_no||'',r.review?.issued_on||'',r.dueDate||'',(r.gross/100).toFixed(2),(r.received/100).toFixed(2)])];
const normalized=(s:string)=>s.trim().toLowerCase();
function excelDate(v='') {
  if (/^\d{5}$/.test(v)) return new Date((Number(v)-25569)*86400000).toISOString().slice(0,10);
  return /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v) ? v : '';
}
const minor=(s='')=>/^\d+(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):NaN;

export function preview(data:string[][],rows:BillingRow[],today:string) {
  if (data.length<2 || !data[0] || ![original.length,header.length].includes(data[0].length) || header.slice(0,data[0].length).some((v,i)=>data[0][i]!==v)) throw Error();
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
  const paymentKeys=(client:string,date:string,cash:number,ref:string)=>['ref:'+normalized(ref),JSON.stringify([client,date,cash])];
  const add=(key:string)=>counts.set(key,(counts.get(key)||0)+1);
  for(const row of rows) for(const p of row.receipts||[]) if(!p.voidedAt){
    paymentKeys(row.clientId,p.paymentDate,p.amountMinor,p.reference||'').forEach(add);
  }
  for (const {line:[id,,,number,,,,,cash,date,ref]} of lines) {
    if(minor(cash)>0) paymentKeys(byId.get(id)?.clientId||'',excelDate(date),minor(cash),ref||'').forEach(add);
    for(const key of ['id:'+id,'no:'+normalized(number||'')]) counts.set(key,(counts.get(key)||0)+1);
  }
  return lines.map(({line:[id,company,start,no='',issued,due,gross,paid,cash='',payment='',reference='',credit='',reason='',...extra],index})=>{
    const row=byId.get(id);
    const invoice=normalized(no);
    const date=excelDate(issued);
    const end=excelDate(due);
    const issues:string[]=[];
    const amount=minor(cash||'0');
    const adjustment=minor(credit||'0');
    const paymentDate=excelDate(payment);
    if((cash || payment || reference || credit || reason) && (row?.review || data[0].length!==header.length)) issues.push('Use the invoice editor for existing invoices');
    if(!Number.isSafeInteger(amount) || (amount>0 ? !paymentDate || paymentDate.startsWith('0000') || paymentDate>today || !reference.trim() || reference.length>120 : !!(payment || reference))) issues.push('Check new receipt, date and reference');
    if(amount>0 && paymentKeys(row?.clientId||'',paymentDate,amount,reference).some(k=>(counts.get(k)||0)>1)) issues.push('Possible duplicate receipt');
    if(!Number.isSafeInteger(adjustment) || (adjustment>0 && !reason.trim()) || reason.length>1000 || (row && amount+adjustment>row.gross-row.received)) issues.push('Check credit, reason and remaining balance');
    const matches=!!row && !extra.length && row.clientName.trim()===company && row.periodStart===excelDate(start);
    if (!matches) issues.push('Check company and service month');
    if ((counts.get('id:'+id)||0)>1) issues.push('Repeated month ID');
    if (!invoice || no.length>100) issues.push('Check invoice number');
    else if ((counts.get('no:'+invoice)||0)>1 || Array.from(existing.get(invoice)||[]).some(other=>other!==id)) issues.push('Duplicate invoice number');
    if (!date || !end || date.startsWith('0000') || end.startsWith('0000') || date>today || end<date) issues.push('Check invoice dates');
    if (row && (row.gross!==minor(gross) || row.received!==minor(paid))) issues.push('Amounts differ');
    if (row?.review && (invoice!==normalized(row.review.invoice_no) || date!==row.review.issued_on || end!==row.dueDate)) issues.push('Existing invoice differs');
    const input=matches && !row.review && !issues.length ? {
      cycle_id:id,client_id:row.clientId,period_start:row.periodStart,invoice_no:no,issued_on:date,due_on:end,
      gross_minor:row.gross,receipts:receiptSet(row.receipts||[]),cash_minor:amount,payment_date:paymentDate,
      reference,credit_minor:adjustment,reason
    }:undefined;
    return {index,row:matches?row:undefined,company,start,no,date,end,gross,paid,issues,input,cash,paymentDate,reference,credit,reason};
  });
}
