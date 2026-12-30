import { billingStatusLabels, type BillingRow } from './billingReports';
import { dayGap } from './paymentAttention';

export function billingExport(rows: BillingRow[], today: string, t: (label: string) => string) {
  const money = (minor: number) => (minor / 100).toFixed(2);
  const amounts = ['Gross charge', 'Credit', 'Net charge', 'Received', 'Outstanding', 'Unverified', 'Disputed'];
  return [
    [
      ...['Balance date', 'Company', 'Package', 'Service period', 'Period ends', 'Invoice number',
        'Invoice date', 'Payment due date', 'Payment status', 'Days overdue'].map(label => t(label)),
      ...amounts.map(label => t(label) + ' (MYR)'),
    ],
    ...rows.map(row => [
      today, row.clientName, row.packageName, row.periodStart, row.periodEnd, row.review?.invoice_no,
      row.review?.issued_on, row.dueDate, t(billingStatusLabels[row.status]),
      row.verified && row.outstanding > 0 && row.dueDate ? Math.max(0, dayGap(row.dueDate, today)) : '',
      ...[row.gross, row.credit, row.total, row.received, row.outstanding, row.unverified, row.disputed].map(money),
    ]),
  ];
}
