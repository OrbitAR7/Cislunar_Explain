import type { Chapter } from '../app/types';

/** Chapters planned for the next version: listed in the table of contents, not yet available. */
function planned(id: string, title: string): Chapter {
  return {
    id,
    title,
    available: false,
    body: [],
    enter: () => {},
    exit: () => {},
    frame: () => {},
    readout: () => [],
    describe: () => '',
    legend: () => [],
    cameraViews: () => [],
    sources: [],
    limits: '',
  };
}

export const navigationChapter = (): Chapter => planned('navigation', 'Navigation');
export const constellationChapter = (): Chapter => planned('constellation', 'A navigation constellation for the Moon');
