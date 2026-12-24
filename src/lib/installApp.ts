/** Chrome's own "install" question, kept so the menu can ask it when a person wants it. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let waitingPrompt: InstallPromptEvent | null = null;

export const watchInstallPrompt = () => {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    waitingPrompt = event as InstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => { waitingPrompt = null; });
};

export const hasInstallPrompt = () => waitingPrompt !== null;

/** Asks once; the browser does not allow the same question twice. */
export const askToInstall = async (): Promise<boolean> => {
  const prompt = waitingPrompt;
  if (!prompt) return false;
  waitingPrompt = null;
  await prompt.prompt();
  return (await prompt.userChoice).outcome === 'accepted';
};

export const isInstalledApp = () => (
  window.matchMedia('(display-mode: standalone)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true
);

/** iPads report themselves as a Mac, but a Mac has no touch screen. */
export const isAppleTouchDevice = (agent = navigator.userAgent, touchPoints = navigator.maxTouchPoints) => (
  /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1)
);

export const canOfferHomeScreen = () => (
  !isInstalledApp() && (isAppleTouchDevice() || /Android/.test(navigator.userAgent))
);
