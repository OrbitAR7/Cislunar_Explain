import * as THREE from 'three';
import type { App } from '../app/App';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { flat, FLOWN, loop } from './family';
import { at, CRAFT, DEG, DOT, MOON, PATH, StepBase, type Add } from './step';

export const FLIGHT = loop(FLOWN);

/** A step about the spacecraft on the loop of step 7: draws the loop, the Moon and the spacecraft. */
export abstract class OnLoop extends StepBase {
  protected override sun = -120 * DEG;
  protected readonly craft = marker(CRAFT, 0.034);
  protected path!: FatLine;
  /** draw the loop from every computed point, for views from very close */
  protected readonly fineLoop: boolean = false;
  /** px between the spacecraft and its name */
  protected readonly nameGap: number = DOT.gap;
  private readonly s = new Float64Array(6);

  protected build(app: App, add: Add): void {
    const fine = this.fineLoop ? Array.from({ length: FLIGHT.table.n + 1 }, (_, i) => at(FLIGHT.table.states, new THREE.Vector3(), 6 * i)) : FLIGHT.points;
    this.path = add(new FatLine(fine.length, { color: PATH, width: 1.6, opacity: 0.6 }));
    this.path.set(flat(fine), fine.length);
    add(this.sized(this.craft, 42));
    app.scene.labels.add('Moon', () => MOON, '', { radius: () => 0.5 });
    app.scene.labels.add('spacecraft', () => (this.craft.visible ? this.craft.position : null), 'craft', { gap: this.nameGap });
  }

  protected frameView(duration = 1.8): void {
    this.fit([...FLIGHT.points, MOON, new THREE.Vector3(MOON.x, this.small ? 9 : 2.4, 0), new THREE.Vector3(MOON.x, -20, 0)], -38 * DEG, 8 * DEG, { duration });
  }

  /** Where the plan has the spacecraft at a time after the far end. */
  protected onPlan(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const T = FLIGHT.table.period;
    FLIGHT.table.stateAt(((t % T) + T) % T, this.s);
    return at(this.s, out);
  }
}
