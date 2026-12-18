import type { App } from './App';
import type { Binding } from '../ui/widgets';

export type Tag = 'live' | 'pre';

export interface ReadoutRow {
  label: string;
  value: string;
  /** LIVE (computed in the browser now) or PRECOMPUTED (from a research package) */
  tag?: Tag;
  /** where a precomputed value comes from, shown on hover/focus */
  source?: string;
  color?: string;
}

export interface LegendItem {
  label: string;
  color: string;
  kind: 'line' | 'dot' | 'ring' | 'diamond';
}

export interface Beat {
  id: string;
  label: string;
}

export interface CameraView {
  label: string;
  go: () => void;
}

export interface SourceLink {
  text: string;
  href: string;
}

export interface Chapter {
  id: string;
  title: string;
  /** false for chapters planned for a later version */
  available: boolean;
  /** paragraphs; only <b>, <i>, <sub>, <sup> markup */
  body: string[];
  beats?: Beat[];
  /** the beat that is active, for aria-pressed */
  activeBeat?(): string | null;
  beat?(id: string): void;
  enter(app: App): void;
  exit(app: App): void;
  /** called every animation frame with the real elapsed time in seconds */
  frame(app: App, dtReal: number): void;
  /** controls for the briefing panel; push UI refreshers into `bindings` */
  controls?(app: App, bindings: Binding[]): HTMLElement[];
  readout(app: App): ReadoutRow[];
  /** a text equivalent of what the scene shows now */
  describe(app: App): string;
  legend(app: App): LegendItem[];
  cameraViews(app: App): CameraView[];
  instrument?(app: App, bindings: Binding[]): HTMLElement | null;
  sources: SourceLink[];
  limits: string;
  /** multiplies the simulation rate (e.g. slow motion through perilune) */
  rateScale?(app: App): number;
  /** whether the frame switch applies in this chapter */
  frames?: boolean;
}
