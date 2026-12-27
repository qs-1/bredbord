// On a phone, Back (its button or a swipe) shuts what's open on the desk, one thing at a time, before it leaves.
// One extra step is kept in the history only while something is open, for Back to use up.

/** `shut` shuts one thing. Gives what to call when something may have been opened or shut. */
export function backShuts(isOpen: () => boolean, shut: () => void): () => void {
  let kept = false;
  /** The step is on its way out, which takes a moment. */
  let going = false;
  const look = (): void => {
    // One put in now would go out with it, and the next thing shut would leave the page.
    if (going) return;
    const open = isOpen();
    if (open === kept) return;
    kept = open;
    if (open) history.pushState({ bredbord: 'open' }, '');
    else {
      going = true;
      history.back();
    }
  };
  window.addEventListener('popstate', () => {
    if (going) going = false;
    else {
      kept = false;
      shut();
    }
    look();
  });
  return look;
}
