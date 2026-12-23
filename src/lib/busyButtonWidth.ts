/**
 * A button that starts saving swaps its label for a shorter or longer one. Note
 * its width as it is pressed, so index.css can keep it from shrinking and
 * moving the buttons beside it. Pressing Enter in a form also counts as a click.
 */
export const keepBusyButtonWidth = () => {
  const remember = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (button && button.getAttribute('aria-busy') !== 'true') button.style.setProperty('--idle-width', `${button.offsetWidth}px`);
  };
  document.addEventListener('click', remember, true);
  return () => document.removeEventListener('click', remember, true);
};
