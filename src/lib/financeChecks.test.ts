import {it,expect} from 'vitest';
import type {BillingRow} from './billingReports';
import type {InvoiceReview} from './reconciliation';
import {bankCheck,batches} from './financeChecks';
const p={paymentDate:'2026-04-02',reference:'ABC',id:'one',amountMinor:943};
const row={clientId:'a',cycleId:'b',receipts:[p,{...p,id:'two',voidedAt:'2026-04-03'}]} as BillingRow;
const line='2026-04-02\t9.43\tabc';
it('matches unique live receipts in cents and never allocates duplicates',()=>{
  expect(bankCheck([row],line).checks[0].item?.p.id).toBe('one');
  expect(bankCheck([row],line+'\n'+line).unmatched).toHaveLength(1);
  expect(bankCheck([row,row],line).checks[0].status).toBe('Ambiguous match');
  expect(bankCheck([row],line.replace('9.43','9.44')).checks[0].item).toBeUndefined();
  expect(bankCheck([row],'2026-02-31\t9.43\tabc').checks[0].status).toBe('Invalid bank line');
});
it('preserves original import totals across revisions and scopes by client',()=>{
  const r={cycle_id:'b',client_id:'a',revision:1,terms:'Import 12345678-1234-4321-8123-123456789000',gross_minor:1000,credit_minor:50} as InvoiceReview;
  expect(batches([row],[r,{...r,client_id:'other'},{...r,revision:2}])[0][1].gross).toBe(1000);
});
