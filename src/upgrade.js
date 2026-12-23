// Settings from an older Aster (or from a settings code made by one), brought up to date before
// anything reads them. Each step looks at what is saved, so it does nothing once it has run.
import { readJson } from './util.js';

const set = (k, v) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));

// 2.1: News is the World page's first view, and Notes is gone (notes-saved.js keeps what was in it).
function pages21() {
  const page = localStorage.getItem('page');
  if (page === 'news') { set('page', 'world'); set('worldView', 'news'); }
  if (page === 'notes') set('page', 'music');
  localStorage.removeItem('setCat'); // Settings' old categories
  const hidden = readJson('railHidden');
  if (Array.isArray(hidden) && hidden.some((p) => p === 'news' || p === 'notes')) {
    // World stays in the sidebar if either of the two pages did.
    const both = hidden.includes('news') && hidden.includes('world');
    set('railHidden', hidden.filter((p) => p !== 'news' && p !== 'notes' && (p !== 'world' || both)));
  } else if (Array.isArray(hidden) && hidden.includes('world') && readJson('railOrder')?.includes?.('news')) {
    set('railHidden', hidden.filter((p) => p !== 'world')); // News was showing
  }
  const order = readJson('railOrder');
  if (Array.isArray(order) && order.some((p) => p === 'news' || p === 'notes')) {
    // The two together sit where the first of them was.
    const at = order.find((p) => p === 'news' || p === 'world');
    set('railOrder', order.filter((p) => p !== 'notes' && !((p === 'news' || p === 'world') && p !== at)).map((p) => (p === at ? 'world' : p)));
  }
}

try { pages21(); } catch (e) { console.error('Older settings', e); }
