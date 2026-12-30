import { getBillingTotals, billingStatusLabels, type BillingRow } from './billingReports';

export function clientStatement(rows: BillingRow[], clientId: string, from: string, to: string, today: string) {
  const selected = rows.filter(row => row.clientId === clientId && (!from || row.billingDate >= from) && (!to || row.billingDate <= to));
  const totals = getBillingTotals(selected);
  const overdue = selected.reduce((sum,row) => sum + (row.dueDate && row.dueDate < today ? row.outstanding : 0), 0);
  const metrics: [string,number][] = [
    ['Net invoiced',totals.total], ['Total received',totals.received + totals.unissuedReceived],
    ['Outstanding',totals.outstanding], ['Overdue',overdue], ['Credits and waivers',totals.credit],
    ['Unissued',totals.unissued], ['Unverified',totals.unverified], ['Disputed',totals.disputed],
  ];
  return { selected, metrics };
}

export function statementTable(statement: ReturnType<typeof clientStatement>, t: (key:string)=>string) {
  const amount = (value:number) => (value/100).toFixed(2);
  const columns = ['Invoice date','Invoice number','Service period','Payment due date','Payment status',
    'Gross charge','Credit','Net charge','Received','Outstanding','Unverified','Disputed'];
  return [
    columns.map(k=>t(k)),
    ...statement.selected.map(row=>[
      row.review?.issued_on || '', row.review?.invoice_no || t('Unissued'),
      row.periodStart + ' – ' + row.periodEnd, row.dueDate || '', t(billingStatusLabels[row.status]),
      ...[row.gross,row.credit,row.total,row.received,row.outstanding,row.unverified,row.disputed].map(amount),
    ]),
  ];
}
