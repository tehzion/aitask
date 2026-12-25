import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock('./supabaseClient', () => ({
  shouldUseSecureSupabase: () => true,
  supabase: { storage: { from: () => ({ upload: mocks.upload }) } },
}));
import { clearPendingServiceFiles, listPendingServiceFiles, uploadServiceFile } from './serviceFiles';
import { SERVICE_FILE_CONTENT_ERROR, SERVICE_FILE_EMPTY_ERROR, SERVICE_FILE_HEIC_ERROR, SERVICE_FILE_SIZE_ERROR } from './serviceFileTypes';

beforeEach(() => { mocks.upload.mockReset(); clearPendingServiceFiles(); });
afterEach(() => { clearPendingServiceFiles(); });

it('keeps an uncertain upload when storage returns a network error', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'Failed to fetch', status: 0 } });
  const file = { name: 'brief.pdf', type: 'application/pdf', size: 12 } as File;
  const result = await uploadServiceFile({ file, workspaceId: 'aitask-main', clientId: 'qa-client', cycleId: 'qa-cycle', userId: 'qa-pm' });
  expect(result.ok).toBe(false);
  expect(listPendingServiceFiles('qa-pm')).toHaveLength(1);
});

it('retries an uncertain upload with its original object path', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'Failed to fetch', status: 0 } });
  mocks.upload.mockResolvedValueOnce({ error: null });
  const file = { name: 'brief.pdf', type: 'application/pdf', size: 12 } as File;
  const input = { file, workspaceId: 'aitask-main', clientId: 'qa-client', cycleId: 'qa-cycle', userId: 'qa-pm' };
  expect((await uploadServiceFile(input)).ok).toBe(false);
  expect((await uploadServiceFile(input)).ok).toBe(true);
  expect(mocks.upload.mock.calls[1][0]).toBe(mocks.upload.mock.calls[0][0]);
  expect(listPendingServiceFiles('qa-pm')).toHaveLength(1);
});

it('accepts an existing object only when retrying the same uncertain upload', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'Failed to fetch', status: 0 } });
  mocks.upload.mockResolvedValueOnce({ error: { message: 'Duplicate', status: 409 } });
  const file = { name: 'art.png', type: 'image/png', size: 5 } as File;
  const input = { file, workspaceId: 'aitask-main', clientId: 'qa-client', cycleId: 'qa-cycle', userId: 'qa-pm' };
  expect((await uploadServiceFile(input)).ok).toBe(false);
  expect((await uploadServiceFile(input)).ok).toBe(true);
  expect(mocks.upload.mock.calls[1][0]).toBe(mocks.upload.mock.calls[0][0]);
});

const input = (file: File) => ({ file, workspaceId: 'aitask-main', clientId: 'qa-client', cycleId: 'qa-cycle', userId: 'qa-pm' });

it('finishes a retry when Storage reports the arrived file as HTTP 400 with code 409', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'Failed to fetch' } });
  mocks.upload.mockResolvedValueOnce({ error: { message: 'The resource already exists', status: 400, statusCode: '409' } });
  const file = { name: 'art.png', type: 'image/png', size: 5 } as File;
  expect((await uploadServiceFile(input(file))).ok).toBe(false);
  expect((await uploadServiceFile(input(file))).ok).toBe(true);
  expect(listPendingServiceFiles('qa-pm')).toHaveLength(1);
});

it('never claims a new file is saved because another file has its place', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'The resource already exists', status: 400, statusCode: '409' } });
  expect((await uploadServiceFile(input({ name: 'art.png', type: 'image/png', size: 5 } as File))).ok).toBe(false);
});

it('explains a file the storage plan refuses, and leaves nothing to recover', async () => {
  mocks.upload.mockResolvedValueOnce({ error: { message: 'The object exceeded the maximum allowed size', status: 400, statusCode: '413' } });
  const result = await uploadServiceFile(input({ name: 'clip.mp4', type: 'video/mp4', size: 49 * 1024 * 1024 } as File));
  expect(result).toEqual({ ok: false, error: SERVICE_FILE_SIZE_ERROR });
  expect(listPendingServiceFiles('qa-pm')).toHaveLength(0);
});

it('refuses files that cannot work before sending anything', async () => {
  const bytes = (text: string, name: string, type: string) => {
    const data = Uint8Array.from(text, letter => letter.charCodeAt(0));
    return { name, type, size: data.length, slice: () => ({ arrayBuffer: async () => data.buffer }) } as unknown as File;
  };
  const error = async (file: File) => { const result = await uploadServiceFile(input(file)); return 'error' in result ? result.error : ''; };
  expect(await error({ name: 'big.mp4', type: 'video/mp4', size: 50 * 1024 * 1024 + 1 } as File)).toBe(SERVICE_FILE_SIZE_ERROR);
  expect(await error({ name: 'nothing.pdf', type: 'application/pdf', size: 0 } as File)).toBe(SERVICE_FILE_EMPTY_ERROR);
  expect(await error({ name: 'IMG_1.HEIC', type: '', size: 9 } as File)).toBe(SERVICE_FILE_HEIC_ERROR);
  expect(await error(bytes('\x00\x00\x00\x18ftypheic', 'photo.jpg', 'image/jpeg'))).toBe(SERVICE_FILE_HEIC_ERROR);
  expect(await error(bytes('PK\x03\x04word', 'report.pdf', 'application/pdf'))).toBe(SERVICE_FILE_CONTENT_ERROR);
  expect(await error(bytes('<!DOCTYPE html>', 'page.pdf', 'application/pdf'))).toBe(SERVICE_FILE_CONTENT_ERROR);
  expect(mocks.upload).not.toHaveBeenCalled();
  mocks.upload.mockResolvedValue({ error: null });
  for (const file of [bytes('%PDF-1.7', 'a.pdf', 'application/pdf'), bytes('\x00\x00\x00\x18ftypmp42', 'a.mp4', 'video/mp4'), bytes('\x00\x00\x00\x14ftypqt  ', 'a.mov', 'video/quicktime'), bytes('\xff\xd8\xff\xe0', 'a.jpg', 'image/jpeg')]) expect(await error(file)).toBe('');
});

it('keeps the ending of a very long file name', async () => {
  mocks.upload.mockResolvedValueOnce({ error: null });
  const result = await uploadServiceFile(input({ name: `${'长'.repeat(300)}.pdf`, type: 'application/pdf', size: 5 } as File));
  expect(result.ok && result.attachment.fileName).toMatch(/长\.pdf$/);
  expect(result.ok && result.attachment.fileName.length).toBe(240);
});
