// Listening to the Rust side. One failed hook must not stop a window from starting.
import { listen } from '@tauri-apps/api/event';

export const safeListen = (name, fn) => listen(name, fn).catch(console.error);
