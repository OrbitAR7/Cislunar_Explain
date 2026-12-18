import type { App } from '../app/App';
import type { Chapter } from '../app/types';
export function stationkeepingChapter(_app: App): Chapter {
  return { id: 'stationkeeping', title: 'stationkeeping', available: false, body: [], enter: () => {}, exit: () => {}, frame: () => {}, readout: () => [], describe: () => '', legend: () => [], cameraViews: () => [], sources: [], limits: '' };
}
