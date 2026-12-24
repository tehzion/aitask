import React from 'react';

const PHONE_QUERY = '(max-width: 639px)';

/** True below Tailwind's `sm` width, where long pages fold their secondary parts. */
export const useIsPhone = () => React.useSyncExternalStore(
  onChange => {
    const media = window.matchMedia(PHONE_QUERY);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  },
  () => window.matchMedia(PHONE_QUERY).matches,
  () => false,
);
