// Files dragged over Aster from another app. Only the Shelf takes them: held over its name in the
// side menu, the page opens. Anywhere else they are turned away, or the window would open the file
// in Aster's place. What the Shelf does with them is in shelf.js, which loads with the page.
import { page } from './state.js';
import { setPage } from './pages.js';

const files = (e) => e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (e) => {
  if (!files(e)) return;
  e.preventDefault();
  if (e.target.closest?.('.rail-item[data-page="shelf"]') && page !== 'shelf') setPage('shelf');
  const can = e.dataTransfer.effectAllowed;
  e.dataTransfer.dropEffect = page !== 'shelf' ? 'none' : /copy|all|uninitialized/i.test(can) ? 'copy' : 'link';
});
document.addEventListener('drop', (e) => { if (files(e)) e.preventDefault(); });
