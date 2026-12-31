import React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils';
import { usePageMemory } from '../hooks/usePageMemory';

/**
 * A part of a page that stays closed until someone needs it. `open` opens it
 * by itself, for something that needs attention or a link that points inside.
 * `remember` names it, so it is still open after coming back from a task in it.
 */
const Fold: React.FC<{ title: React.ReactNode; note?: React.ReactNode; open?: boolean; scrollOnOpen?: boolean; remember?: string; className?: string; summaryClassName?: string; children: React.ReactNode }> = ({ title, note, open = false, scrollOnOpen, remember, className, summaryClassName, children }) => {
  const [isOpen, setIsOpen] = usePageMemory(remember, open);
  React.useEffect(() => { if (open) setIsOpen(true); }, [open, setIsOpen]);
  const anchor=React.useRef<HTMLDetailsElement>(null);
  React.useEffect(()=>{
    if(!scrollOnOpen || !open) return;
    const frame=requestAnimationFrame(()=>anchor.current?.querySelector('summary')?.scrollIntoView({block:'center'}));
    return ()=>cancelAnimationFrame(frame);
  },[open,scrollOnOpen]);
  return (
    <details ref={anchor} open={isOpen} onToggle={event => { if (event.target === event.currentTarget) setIsOpen(event.currentTarget.open); }} className={className}>
      <summary className={cn('flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-control text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/45 [&::-webkit-details-marker]:hidden', summaryClassName)}>
        <span className="min-w-0"><span className="font-semibold text-ink">{title}</span>{note && <span className="text-muted"> · {note}</span>}</span>
        <ChevronDown aria-hidden="true" className={cn('ml-auto h-4 w-4 shrink-0 text-muted transition-transform duration-160', isOpen && 'rotate-180')} />
      </summary>
      {children}
    </details>
  );
};

export default Fold;
