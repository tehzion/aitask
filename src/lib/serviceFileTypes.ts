import type { AttachmentRef } from '../types';

// Kept apart from serviceFiles.ts so a page can tell what a file is without
// loading the upload and download code before it is needed.
export const SERVICE_FILE_ACCEPT = '.pdf,image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
export const SERVICE_FILE_TYPE_ERROR = 'Only PDF, image, or video (MP4, WebM, MOV) files are allowed.';
// The file storage plan refuses any single file above 50 MB, whatever the
// bucket itself allows. Raise this only together with that plan limit.
export const SERVICE_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const SERVICE_FILE_SIZE_ERROR = 'Files must be 50 MB or smaller. For a larger file, share a link instead.';
export const SERVICE_FILE_EMPTY_ERROR = 'This file is empty. Choose another file.';
export const SERVICE_FILE_HEIC_ERROR = 'This iPhone photo format (HEIC) cannot be shown to everyone. Save it as JPG, then upload it again.';
export const SERVICE_FILE_CONTENT_ERROR = 'This file is not really a PDF, image or video. Export it again, then upload it.';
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

/** Why this file cannot be uploaded, before anything is sent. */
export const getServiceFileProblem = (file: Pick<File, 'name' | 'type' | 'size'>): string | null => {
  if (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) return SERVICE_FILE_HEIC_ERROR;
  if (!getServiceFileMimeType(file)) return SERVICE_FILE_TYPE_ERROR;
  if (file.size === 0) return SERVICE_FILE_EMPTY_ERROR;
  return file.size > SERVICE_FILE_MAX_BYTES ? SERVICE_FILE_SIZE_ERROR : null;
};

/**
 * Looks at how the file starts, because its name and type can be wrong. Only
 * contents that are clearly something else are refused, so an unusual but
 * valid PDF or video still goes through.
 */
export const getServiceFileContentProblem = async (file: File): Promise<string | null> => {
  let head = '';
  try {
    const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    head = Array.from(bytes, byte => String.fromCharCode(byte)).join('');
  } catch { return null; }
  if (/^[\s\S]{4}ftyp(?:hei[cfmsx]|hev[cmsx]|mif1|msf1)/.test(head)) return SERVICE_FILE_HEIC_ERROR;
  const other = ['MZ', 'PK\x03\x04', '\x7fELF', '#!'].some(start => head.startsWith(start));
  if (other || /^(?:\xef\xbb\xbf)?\s*<(?:!doctype|html|script|svg|\?xml)/i.test(head)) return SERVICE_FILE_CONTENT_ERROR;
  return null;
};

export const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export type ServiceFilePreviewKind = 'image' | 'video' | 'pdf';

/** How a file can be shown in the app; undefined means it can only be downloaded. */
export const getServiceFilePreviewKind = (attachment: Pick<AttachmentRef, 'fileName' | 'mimeType'>): ServiceFilePreviewKind | undefined => {
  const mimeType = getServiceFileMimeType({ name: attachment.fileName, type: attachment.mimeType || '' });
  if (!mimeType) return undefined;
  return mimeType === 'application/pdf' ? 'pdf' : mimeType.startsWith('video/') ? 'video' : 'image';
};
