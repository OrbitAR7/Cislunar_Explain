import { h, setText } from './dom';

/** A large live figure on the stage, top left (the impacts of a cloud, the annual ΔV). */
export class StatOverlay {
  readonly root: HTMLElement;
  private readonly label = h('div', { class: 'stat-label' });
  private readonly value = h('div', { class: 'stat-value' });
  private readonly note = h('div', { class: 'stat-note' });

  constructor(stage: HTMLElement | null | undefined) {
    this.root = h('div', { class: 'overlay stat', role: 'status', 'aria-live': 'off' }, this.label, this.value, this.note);
    this.root.hidden = true;
    stage?.append(this.root);
  }

  set(label: string, value: string, note = ''): void {
    setText(this.label, label);
    setText(this.value, value);
    setText(this.note, note);
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }

  remove(): void {
    this.root.remove();
  }
}
