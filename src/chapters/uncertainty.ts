import type { App } from '../app/App';
import type { Chapter } from '../app/types';
export function uncertaintyChapter(_app: App): Chapter {
  return { id: 'uncertainty', title: 'uncertainty', available: false, body: [], enter: () => {}, exit: () => {}, frame: () => {}, readout: () => [], describe: () => '', legend: () => [], cameraViews: () => [], sources: [], limits: '' };
}
