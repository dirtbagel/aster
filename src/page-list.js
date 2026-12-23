// Aster's pages, in the sidebar's order as it comes. Settings always sits last, on 9.
export const PAGE_NAMES = {
  music: 'Music', weather: 'Weather', pc: 'PC stats', launcher: 'Launcher', shelf: 'Shelf', activity: 'Activity', world: 'World', mine: 'My page',
};
export const RAIL_PAGES = Object.keys(PAGE_NAMES);
export const PAGES = [...RAIL_PAGES, 'settings'];
