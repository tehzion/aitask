import React from 'react';
import { useIsPhone } from '../hooks/useIsPhone';
import { cn } from '../lib/utils';
import Fold from './Fold';
import { cardBase } from './uiTokens';

/**
 * One closed row on a phone, so what the page is for comes sooner. The title
 * and note still say what is inside. Wider screens show the content as it is.
 */
const PhoneFold: React.FC<React.ComponentProps<typeof Fold>> = ({ className, summaryClassName, children, ...fold }) => {
  if (!useIsPhone()) return <>{children}</>;
  return (
    <Fold {...fold} className={cn(cardBase, 'overflow-hidden', className)} summaryClassName={cn('px-4 py-2', summaryClassName)}>
      <div className="border-t border-line/70 [&>*]:rounded-none [&>*]:border-0 [&>*]:shadow-none">{children}</div>
    </Fold>
  );
};

export default PhoneFold;
