import type { BillingRow } from './billingReports';
import type { InvoiceReview } from './reconciliation';

export const invoiceLink=(r:BillingRow)=>'/reports?view=billing&billingView=reconciliation&billingQueue=all&billingCompany='+encodeURIComponent(r.clientId)+'#invoice-'+encodeURIComponent(r.cycleId);

export function batches(rows:BillingRow[],reviews:InvoiceReview[]){
  const result=new Map<string,{actor:string;at:string;rows:BillingRow[];gross:number;credit:number}>();
  const visible=new Map(rows.map(r=>[r.cycleId,r]));
  for(const review of reviews){
    const row=visible.get(review.cycle_id);
    if(!row || row.clientId!==review.client_id || review.revision!==1 || !/^Import [a-f0-9-]{36}$/.test(review.terms)) continue;
    const id=review.terms.slice(7);
    const group=result.get(id) || {actor:review.actor_id,at:review.created_at,rows:[],gross:0,credit:0};
    group.rows.push(row);
    group.gross+=review.gross_minor;
    group.credit+=review.credit_minor;
    result.set(id,group);
  }
  return [...result.entries()].sort((a,b)=>b[1].at.localeCompare(a[1].at));
}

// A bank line is a candidate only when both sides of the match are unique.
// No fuzzy matching by customer name or automatic posting.
export function bankCheck(rows:BillingRow[],text:string){
  const key=(date:string,amount:number,reference:string)=>JSON.stringify([date,amount,reference.trim().toLowerCase()]);
  const records=rows.flatMap(row=>row.receipts.filter(p=>!p.voidedAt).map(p=>({row,p})));
  const keys=new Map<string,typeof records>();
  for(const record of records){
    const {paymentDate,amountMinor,reference}=record.p;
    const k=key(paymentDate,amountMinor,reference||'');
    const list=keys.get(k)||[];
    list.push(record);keys.set(k,list);
  }
  const counts=new Map<string,number>();
  const lines=text.split(/\r?\n/).flatMap((line,i)=>{
    if(!line.trim()) return [];
    const [date,amount,ref,...extra]=line.split('\t').map(s=>s.trim());
    const value=Math.round(Number(amount)*100);
    const valid=!extra.length && !!ref && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().startsWith(date) && /^\d+(\.\d{1,2})?$/.test(amount) && Number.isSafeInteger(value) && value>0;
    const k=valid?key(date,value,ref):'';
    counts.set(k,(counts.get(k)||0)+1);
    return [{number:i+1,k,date,amount,ref}];
  });
  const matched=new Set<string>();
  const checks=lines.map(line=>{
    const found=keys.get(line.k)||[];
    const status=!line.k?'Invalid bank line':(counts.get(line.k)||0)>1 || found.length>1?'Ambiguous match':!found.length?'No receipt found':'Exact match';
    const item=status==='Exact match'?found[0]:undefined;
    if(item) matched.add(item.p.id);
    return {...line,status,item};
  });
  return {checks,unmatched:records.filter(r=>!matched.has(r.p.id))};
}
