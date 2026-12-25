import '../lib/pageCopy';
import React from 'react';
import { Download, Eye } from 'lucide-react';
import type { AttachmentRef } from '../types';
import { getServiceFilePreviewKind } from '../lib/serviceFileTypes';
import { useI18n } from './I18nProvider';
import { DialogSkeleton } from './PageSkeleton';

const FilePreview = React.lazy(() => import('./FilePreview'));
const NO_MARKS: never[] = [];

/** Files on an update: open one here, or save it to the device. */
export default function SharedFiles({ files, downloadingId, onDownload }: {
  files: AttachmentRef[];
  downloadingId: string | null;
  onDownload: (file: AttachmentRef) => void;
}) {
  const { t } = useI18n();
  const [previewId, setPreviewId] = React.useState<string | null>(null);
  const preview = files.find(file => file.id === previewId);
  if (!files.length) return null;
  const button = 'inline-flex min-h-11 items-center gap-2 px-3 text-left text-sm font-semibold text-ink transition-colors duration-160 hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/35 disabled:cursor-wait disabled:opacity-60';
  return <div className="mt-3 flex flex-wrap gap-2">
    {files.map(file => {
      const downloading = downloadingId === file.id;
      const canPreview = Boolean(getServiceFilePreviewKind(file));
      return <div key={file.id} className="flex max-w-full items-stretch overflow-hidden rounded-control border border-line">
        {canPreview && <button type="button" aria-label={`${file.fileName} ${t('Preview')}`} onClick={() => setPreviewId(file.id)} className={`${button} min-w-0`}>
          <Eye className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" /><span data-i18n-skip className="min-w-0 break-words [overflow-wrap:anywhere]">{file.fileName}</span>
        </button>}
        <button type="button" disabled={downloadingId !== null} aria-busy={downloading} aria-label={`${file.fileName} ${t(downloading ? 'Downloading…' : 'Download')}`} onClick={() => onDownload(file)} className={`${button} min-w-11 justify-center ${canPreview ? 'border-l border-line' : ''}`}>
          <Download className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />{!canPreview && <span data-i18n-skip className="min-w-0 break-words [overflow-wrap:anywhere]">{file.fileName}</span>}
        </button>
      </div>;
    })}
    {preview && <React.Suspense fallback={<DialogSkeleton />}><FilePreview file={preview} marks={NO_MARKS} onDownload={() => onDownload(preview)} onClose={() => setPreviewId(null)} /></React.Suspense>}
  </div>;
}
