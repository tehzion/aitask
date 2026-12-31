export const stages={review:'Under review',negotiating:'Negotiating',renewed:'Renewed',declined:'Not renewing'};
export type Entry={pic_id?:string|null;next_date?:string|null;term_end:string;id:string; plan_id:string; client_id:string; actor_id:string; revision:number; created_at:string;
  stage:keyof typeof stages; expected_minor:number|null; reason:string};
