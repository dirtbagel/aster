// The keys that open search (search.js, which loads the first time they're used):
// Ctrl+K anywhere, even while typing in a field; / when not typing.

let search = null;
export const searchOpen = () => Boolean(search?.searchOpen());

export function initSearch(opts) {
  let typed = null; // what's typed while the code loads, so quick fingers lose nothing
  const open = async () => {
    typed = '';
    try { search ??= await import('./search.js'); } catch (e) { console.error('search', e); typed = null; return; }
    search.openSearch(opts, typed);
    typed = null;
  };
  document.addEventListener('keydown', (e) => {
    if (typed !== null) {
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) typed += e.key;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (searchOpen()) search.closeSearch(); else open();
    } else if (k === '/' && !e.ctrlKey && !e.altKey && !e.metaKey && !searchOpen()
      && !e.target.closest('input, textarea, select, [contenteditable], .menu, .setup, .keys-ov, .mp-sheet')) {
      e.preventDefault();
      open();
    }
  }, true);
}
