import { expect,it } from 'vitest';
import { template,preview,header } from './financePreview';
import type { BillingRow } from './billingReports';

const today='2026-12-15';
const row={cycleId:'a',clientName:'Test',periodStart:'2026-12-01',review:{invoice_no:'A1',issued_on:today},dueDate:today,gross:12550,received:2500} as BillingRow;
it('compares decimals and Excel serial dates without mutating invoices',()=>{
  const data=template([row]);
  data[1][4]=String(Date.parse(today)/86400000+25569);
  expect(preview(data,[row],today)[0].issues).toEqual([]);
  data[1][6]='125.51';
  data[1][5]='2026-02-30';
  expect(preview(data,[row],today)[0].issues).toEqual(['Check invoice dates','Amounts differ','Existing invoice differs']);
  expect(row.gross).toBe(12550);
});
it('checks duplicate invoice numbers outside the export and handles missing cells',()=>{
  const other={...row,cycleId:'b'};
  const data=template([row]);
  expect(preview(data,[row,other],today)[0].issues).toContain('Duplicate invoice number');
  expect(preview([...data,data[1]],[row],today)[1].issues).toContain('Repeated month ID');
  expect(preview([header,['unknown']],[row],today)[0].row).toBeUndefined();
  expect(()=>preview([['bad'],[]],[],today)).toThrow();
});

it('keeps spreadsheet row numbers after blank rows and hides a mismatched company link',()=>{
  const data=template([row]);
  data[4]=[...data[1]];
  data[4][1]='Wrong company';
  const check=preview(data,[row],today);
  expect(check).toHaveLength(2);
  expect(check[1]).toMatchObject({index:5,company:'Wrong company',row:undefined});
  expect(check[1].issues).toContain('Check company and service month');
});
