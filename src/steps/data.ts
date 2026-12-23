import type constellationFile from '../data/constellation.json';
import type navigationFile from '../data/navigation.json';

export type Navigation = typeof navigationFile;
export type Constellation = typeof constellationFile;

/** The larger files load on their own, starting with the page; null until they are there. */
export const files: { navigation: Navigation | null; constellation: Constellation | null } = { navigation: null, constellation: null };

const plain = <T>(m: unknown): T => ((m as { default?: T }).default ?? m) as T;

export const navigationReady = import('../data/navigation.json').then((m) => (files.navigation = plain<Navigation>(m)));
export const constellationReady = import('../data/constellation.json').then((m) => (files.constellation = plain<Constellation>(m)));
