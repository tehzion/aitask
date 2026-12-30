import type { ServiceCyclePayment } from '../types';

export type InvoiceReview = {
  id: string;
  actor_id: string;
  created_at: string;
  client_id: string;
  cycle_id: string;
  revision: number;
  invoice_no: string;
  issued_on: string;
  due_on: string;
  terms: string;
  document_path: string;
  decision: 'pending' | 'verified' | 'disputed' | 'waived';
  credit_minor: number;
  gross_minor: number;
  reason: string;
  receipts: Record<string, boolean>;
};
export type ReviewInput = Omit<InvoiceReview,'id' | 'actor_id' | 'created_at'>;

export function receiptSet(receipts: ServiceCyclePayment[]): Record<string, boolean> {
  return Object.fromEntries(receipts.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(receipt => [receipt.id, !!receipt.voidedAt]));
}

export function reconciliation(client: string, cycle: string, gross: number, receipts: ServiceCyclePayment[], history: InvoiceReview[]) {
  const revisions = history.filter(r => r.client_id === client && r.cycle_id === cycle)
    .sort((a,b) => b.revision - a.revision);
  const review = revisions[0];
  const approved = revisions.find(r => r.decision === 'verified' || r.decision === 'waived');
  const samePrice = review?.gross_minor === gross;
  const credit = approved?.gross_minor === gross ? approved.credit_minor : 0;
  const current = samePrice && Object.keys(review.receipts).length === receipts.length &&
    receipts.every(r => review.receipts[r.id] === Boolean(r.voidedAt));
  const decision = current ? review.decision : 'pending';
  const verified = decision === 'verified' || decision === 'waived';
  return { review, credit, verified, decision, current };
}
