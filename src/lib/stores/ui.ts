import { writable } from 'svelte/store';

export const searchOpen = writable(false);
export const mobileMenuOpen = writable(false);
export const notificationsOpen = writable(false);
/** Foglio del tasto «+»: le cose che si fanno più spesso. */
export const quickOpen = writable(false);
