import type { AttachmentRef } from '../types';

// Kept apart from serviceFiles.ts so a page can tell what a file is without
// loading the upload and download code before it is needed.
export const SERVICE_FILE_ACCEPT = '.pdf,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
export const SERVICE_FILE_TYPE_ERROR = 'Only PDF, image, or video (MP4, WebM, MOV) files are allowed.';
export const SERVICE_FILE_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

type ServiceFileMimeType = typeof SERVICE_FILE_ALLOWED_MIME_TYPES[number];

const serviceFileMimeTypes = new Set<string>(SERVICE_FILE_ALLOWED_MIME_TYPES);
const serviceFileMimeByExtension: Record<string, ServiceFileMimeType> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

export const getServiceFileMimeType = (file: Pick<File, 'name' | 'type'>): ServiceFileMimeType | null => {
  const mimeType = file.type.trim().toLowerCase().split(';', 1)[0] || '';
  if (serviceFileMimeTypes.has(mimeType)) return mimeType as ServiceFileMimeType;

  const extension = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
  if ((!mimeType || mimeType === 'application/octet-stream') && serviceFileMimeByExtension[extension]) {
    return serviceFileMimeByExtension[extension];
  }
  return null;
};

export type ServiceFilePreviewKind = 'image' | 'video' | 'pdf';

/** How a file can be shown in the app; undefined means it can only be downloaded. */
export const getServiceFilePreviewKind = (attachment: Pick<AttachmentRef, 'fileName' | 'mimeType'>): ServiceFilePreviewKind | undefined => {
  const mimeType = getServiceFileMimeType({ name: attachment.fileName, type: attachment.mimeType || '' });
  if (!mimeType) return undefined;
  return mimeType === 'application/pdf' ? 'pdf' : mimeType.startsWith('video/') ? 'video' : 'image';
};
