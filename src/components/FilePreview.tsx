import '../lib/pageCopy';
import React from 'react';
import { Download, MapPin, X } from 'lucide-react';
import type { AttachmentRef } from '../types';
import { formatFileMark, formatMarkTime, type FileMark } from '../lib/fileMarks';
import { getServiceFilePreviewKind, openServiceFilePreview } from '../lib/serviceFiles';
import { cn } from '../lib/utils';
import { useI18n } from './I18nProvider';
import ModalShell from './ModalShell';
import { Button } from './ui';
import { inputBase } from './uiTokens';

interface FilePreviewProps {
  file: AttachmentRef;
  /** Marks already written about this file, including ones not sent yet. */
  marks: FileMark[];
  /** Set when the viewer may write feedback; receives the finished line. */
  onMark?: (line: string) => void;
  onDownload: () => void;
  onClose: () => void;
}

type Place = { kind: 'spot'; x: number; y: number } | { kind: 'time'; seconds: number };

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] };
const clamp = (value: number) => Math.min(100, Math.max(0, value));

/** Shows a shared image, video or PDF, and lets a reviewer point at one place in it. */
export default function FilePreview({ file, marks, onMark, onDownload, onClose }: FilePreviewProps) {
  const { t } = useI18n();
  const titleId = React.useId();
  const kind = getServiceFilePreviewKind(file);
  const [url, setUrl] = React.useState('');
  const [failed, setFailed] = React.useState(false);
  const [place, setPlace] = React.useState<Place | null>(null);
  const [note, setNote] = React.useState('');
  const [added, setAdded] = React.useState(false);
  const video = React.useRef<HTMLVideoElement>(null);
  const noteInput = React.useRef<HTMLInputElement>(null);
  const fileRef = React.useRef(file); fileRef.current = file;
  const fileKey = `${file.bucket}:${file.path}`;

  React.useEffect(() => {
    let live = true;
    let release = () => {};
    setUrl(''); setFailed(false); setPlace(null); setNote(''); setAdded(false);
    void openServiceFilePreview(fileRef.current).then(result => {
      if (!result.ok) { if (live) setFailed(true); return; }
      if (!live) { result.release(); return; }
      release = result.release;
      setUrl(result.url);
    });
    return () => { live = false; release(); };
  }, [fileKey]);

  const choose = (next: Place) => {
    setPlace(next); setAdded(false);
    window.setTimeout(() => noteInput.current?.focus(), 0);
  };
  const markSpot = (event: React.MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // A key press has no position: start in the middle, then move with the arrow keys.
    if (event.detail === 0 || !box.width || !box.height) { setPlace({ kind: 'spot', x: 50, y: 50 }); setAdded(false); return; }
    choose({ kind: 'spot', x: clamp((event.clientX - box.left) / box.width * 100), y: clamp((event.clientY - box.top) / box.height * 100) });
  };
  const moveSpot = (event: React.KeyboardEvent) => {
    const step = ARROWS[event.key];
    if (!step || place?.kind !== 'spot') return;
    event.preventDefault();
    setPlace({ kind: 'spot', x: clamp(place.x + step[0]), y: clamp(place.y + step[1]) });
  };
  const markMoment = () => {
    video.current?.pause();
    choose({ kind: 'time', seconds: video.current?.currentTime || 0 });
  };
  const add = (event: React.FormEvent) => {
    event.preventDefault();
    // The viewer can sit inside another form's component tree.
    event.stopPropagation();
    if (!place || !note.trim() || !onMark) return;
    onMark(formatFileMark(file.fileName, { ...place, note }));
    setPlace(null); setNote(''); setAdded(true);
  };
  const showMark = (mark: FileMark) => {
    if (mark.kind !== 'time' || !video.current) return;
    video.current.currentTime = mark.seconds;
    video.current.pause();
  };

  const pin = (x: number, y: number, label: React.ReactNode, active = false, key?: React.Key) => (
    <span key={key} aria-hidden="true" style={{ left: `${x}%`, top: `${y}%` }}
      className={cn('pointer-events-none absolute flex h-7 min-w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white px-1 text-xs font-semibold text-white shadow-float', active ? 'bg-red-600' : 'bg-accent dark:text-[rgb(var(--calm-accent-ink))]')}>{label}</span>
  );
  const canMark = Boolean(onMark && url && !failed && kind !== 'pdf');
  const image = <>
    <img src={url} alt={file.fileName} draggable={false} onError={() => setFailed(true)} className="block max-h-[60vh] max-w-full object-contain" />
    {marks.map((mark, index) => mark.kind === 'spot' ? pin(mark.x, mark.y, index + 1, false, index) : null)}
    {place?.kind === 'spot' && pin(place.x, place.y, <MapPin className="h-4 w-4" />, true)}
  </>;

  return (
    <ModalShell labelledBy={titleId} onClose={onClose} panelClassName="max-w-5xl">
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <h2 id={titleId} data-i18n-skip className="min-w-0 truncate text-base font-semibold text-ink">{file.fileName}</h2>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="quiet" data-draft-navigation onClick={onDownload}><Download aria-hidden="true" className="h-4 w-4" />{t('Download')}</Button>
          <button type="button" onClick={onClose} aria-label={t('Close preview')} className="inline-flex h-11 w-11 items-center justify-center rounded-control text-muted hover:bg-inset hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35"><X aria-hidden="true" className="h-5 w-5" /></button>
        </div>
      </header>

      <div className="flex min-h-48 items-center justify-center bg-inset p-3">
        {failed || !kind ? <p role="alert" className="max-w-sm px-4 py-10 text-center text-sm text-ink">{t('This file cannot be shown here. Download it to open it on your device.')}</p>
          : !url ? <p role="status" className="py-10 text-sm text-muted">{t('Opening file…')}</p>
          : kind === 'image' ? (canMark
            ? <button type="button" data-draft-navigation onClick={markSpot} onKeyDown={moveSpot} aria-label={t('Mark a spot on the image')} className="relative inline-block cursor-crosshair focus:outline-none focus-visible:ring-2 focus-visible:ring-accent">{image}</button>
            : <div className="relative inline-block">{image}</div>)
          : kind === 'video' ? <video ref={video} src={url} controls playsInline preload="metadata" onError={() => setFailed(true)} aria-label={file.fileName} className="max-h-[60vh] max-w-full" />
          : <iframe src={url} title={file.fileName} className="h-[65vh] w-full border-0 bg-surface" />}
      </div>

      {kind === 'pdf' && url && !failed && <p className="border-t border-line px-4 py-3 text-sm text-muted sm:px-5">{t('If the pages do not appear, download the file.')}</p>}
      {(canMark || marks.length > 0) && <div className="space-y-3 border-t border-line px-4 py-4 sm:px-5">
        {canMark && !place && <div className="flex flex-wrap items-center gap-3">
          {kind === 'video' && <Button variant="secondary" data-draft-navigation onClick={markMoment}><MapPin aria-hidden="true" className="h-4 w-4" />{t('Mark this moment')}</Button>}
          <p className="text-sm text-muted">{t(kind === 'video' ? 'Pause where something needs to change, then mark it.' : 'Tap the image where something needs to change.')}</p>
        </div>}
        {place && <form onSubmit={add} className="space-y-2">
          <label className="block text-sm font-semibold text-ink">{place.kind === 'time' ? t('ui.changeAtTime', { time: formatMarkTime(place.seconds) }) : t('What should change here?')}
            <input ref={noteInput} value={note} maxLength={300} onChange={event => setNote(event.target.value)} className={cn(inputBase, 'mt-1.5 px-3 py-2 font-normal')} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!note.trim()}>{t('Add to my note')}</Button>
            <Button variant="ghost" data-draft-navigation onClick={() => { setPlace(null); setNote(''); }}>{t('Cancel')}</Button>
          </div>
        </form>}
        {added && <p role="status" className="text-sm text-ink">{t('Added to your note. Close this preview to send it.')}</p>}
        {marks.length > 0 && <ol className="space-y-1" aria-label={t('Marks on this file')}>
          {marks.map((mark, index) => {
            const text = <><span className="calm-number w-10 shrink-0 font-semibold text-ink">{mark.kind === 'time' ? formatMarkTime(mark.seconds) : index + 1}</span><span data-i18n-skip className="min-w-0 break-words text-ink">{mark.note}</span></>;
            return <li key={index}>{mark.kind === 'time' && kind === 'video'
              ? <button type="button" data-draft-navigation onClick={() => showMark(mark)} className="flex min-h-11 w-full items-center gap-2 rounded-control px-2 text-left text-sm hover:bg-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/35">{text}</button>
              : <span className="flex items-baseline gap-2 px-2 py-1 text-sm">{text}</span>}</li>;
          })}
        </ol>}
      </div>}
    </ModalShell>
  );
}
