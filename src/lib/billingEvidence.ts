import { SECURE_WORKSPACE_ID } from './secureWorkspaceIds';
import { supabase } from './supabaseClient';

export const bucket = 'billing-evidence';
export async function uploadEvidence(file: File, client: string, cycle: string) {
  const ext = new Map([['image/png','png'],['application/pdf','pdf'],['image/jpeg','jpg']]).get(file.type);
  if (!ext || !file.size || file.size>5242880) throw new Error('Choose a PDF, PNG or JPG up to 5 MB.');
  const path = [SECURE_WORKSPACE_ID,client,cycle,crypto.randomUUID()+'.'+ext].join('/');
  const {error} = await supabase.storage.from(bucket).upload(path,file,{upsert:false});
  if (error) throw new Error('Attachment upload failed. Try again.');
  return path;
}
