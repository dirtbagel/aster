// Make every Aster window behave like a Windows app rather than a web page.
// WebView2 (the engine inside Aster) still has a browser's right-click menu
// (Back, Reload, Print, Inspect) and browser shortcuts (F5 reloads the app,
// Ctrl+P prints it, Ctrl+F opens a find bar). Built-in Windows apps have none
// of these, so they're switched off here. Text boxes keep their usual
// Cut / Copy / Paste menu, and Aster's own right-click menus still work
// because they handle the event before it reaches the document.

const editable = (t) => t instanceof Element && Boolean(t.closest('input, textarea, [contenteditable=""], [contenteditable="true"]'));

document.addEventListener('contextmenu', (e) => {
  if (!editable(e.target)) e.preventDefault();
});

// Browser shortcuts that have no meaning in Aster. Aster's own shortcuts
// (Ctrl+K, Space, 1-9 and so on) are handled elsewhere and are not touched.
const ctrlKeys = new Set(['KeyR', 'KeyP', 'KeyF', 'KeyG', 'KeyU', 'KeyS', 'KeyJ', 'KeyH', 'KeyO', 'KeyN', 'KeyT']);
const plainKeys = new Set(['F3', 'F5', 'F7', 'BrowserRefresh', 'BrowserBack', 'BrowserForward', 'BrowserSearch']);
document.addEventListener('keydown', (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (plainKeys.has(e.code) || plainKeys.has(e.key)
    || (ctrl && ctrlKeys.has(e.code))
    || (ctrl && e.shiftKey && ['KeyI', 'KeyJ', 'KeyC'].includes(e.code) && !import.meta.env.DEV)
    || (e.altKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !editable(e.target))) {
    e.preventDefault();
  }
}, true);

// Pictures and links can't be dragged out of the window as files.
document.addEventListener('dragstart', (e) => {
  if (e.target instanceof Element && e.target.closest('img, a')) e.preventDefault();
});
