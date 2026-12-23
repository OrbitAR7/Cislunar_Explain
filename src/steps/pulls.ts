import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { GM_EARTH, GM_MOON, L_STAR_KM } from '../physics/cr3bp';
import { equalPull, pulls } from '../physics/tour';
import { FatLine } from '../scene/lines';
import { marker } from '../scene/markers';
import { prefersReducedMotion, S } from '../scene/Scene';
import { num } from '../ui/format';
import { slider, type Binding } from '../ui/widgets';
import { CONSTANTS, CRAFT, DEG, DOT, EARTH, farKm, liveTable, MOON, para, StepBase, type Add } from './step';

const NEAR = 25000;
const FAR = 70000;
/** line width, px for a pull of 1 mm/s² */
const WIDTH = 1.3;
const BLUE = '#7fa6c4';
const GREY = '#cfcabd';

class Pulls extends StepBase {
  id = 'pulls';
  title = 'Two bodies pull';
  body = [
    'A spacecraft near the Moon is pulled by the Moon and by the Earth. The Moon is much closer, but the Earth is 81 times heavier.',
    'Low over the Moon, a spacecraft can simply circle it. But then it keeps passing behind the Moon, out of touch with the Earth. Farther out, both pulls count, and it gets harder.',
    'This tour follows one question: <b>how do you keep a spacecraft near the Moon?</b>',
  ];
  action = '<b>Move the spacecraft</b> with the slider. The thicker line is the stronger pull. Where does the Moon take over from the Earth?';
  lead = 'With two pulls at work, what path does a spacecraft fly?';
  limits = 'Both bodies pull as single points and the Sun is left out. The spacecraft is held still here to compare the pulls; from the next step on it moves.';
  sources = [CONSTANTS];

  private km = FAR;
  private readonly craft = marker(CRAFT, 0.034);
  private toEarth!: FatLine;
  private toMoon!: FatLine;

  protected build(app: App, add: Add): void {
    this.km = FAR;
    this.toEarth = add(new FatLine(2, { color: BLUE, width: 3 }));
    this.toMoon = add(new FatLine(2, { color: GREY, width: 3 }));
    add(this.sized(this.craft, 42));
    app.scene.labels.add('Earth', () => EARTH, '', { place: 'above', radius: () => 1.7 });
    app.scene.labels.add('Moon', () => MOON, '', { place: 'above', radius: () => 0.5 });
    app.scene.labels.add('spacecraft', () => this.craft.position, 'craft', { place: 'below', ...DOT });
    this.note(`The Earth, the Moon and the ${num(L_STAR_KM)} km between them are to scale. The spacecraft is far too small to see, so a dot marks it.`);
  }

  protected frameView(duration = 1.8): void {
    this.fit([EARTH.clone().setX(EARTH.x - 4), MOON.clone().setX(MOON.x + 5), new THREE.Vector3(MOON.x, (-FAR / L_STAR_KM) * S, 0), new THREE.Vector3(50, 9, 0)], 0, 10 * DEG, { duration, margin: 1.06 });
  }

  protected update(): void {
    // until the slider is used, the spacecraft moves in and out by itself
    if (!this.touched && !prefersReducedMotion()) this.km = (FAR + NEAR) / 2 + ((FAR - NEAR) / 2) * Math.cos((2 * Math.PI * Math.max(0, this.seconds - 2)) / 16);
    const p = this.craft.position.set(MOON.x, (-this.km / L_STAR_KM) * S, 0);
    const { earth, moon } = pulls(this.km);
    this.toEarth.set([p.x, p.y, p.z, EARTH.x, EARTH.y, EARTH.z], 2);
    this.toMoon.set([p.x, p.y, p.z, MOON.x, MOON.y, MOON.z], 2);
    this.toEarth.material.linewidth = WIDTH * earth;
    this.toMoon.material.linewidth = WIDTH * moon;
  }

  override controls(app: App, b: Binding[]): HTMLElement[] {
    return [slider('Distance from the Moon', NEAR, FAR, 1000, () => Math.round(this.km / 1000) * 1000, (v) => ((this.touched = true), (this.km = v), app.notify()), (v) => farKm(v), b).root];
  }

  override readout(): ReadoutRow[] {
    const { earth, moon } = pulls(this.km);
    const k = Math.max(earth / moon, moon / earth);
    return [
      { label: 'Stronger pull', value: k < 1.05 ? 'about equal' : earth > moon ? 'the Earth' : 'the Moon', color: k < 1.05 ? undefined : earth > moon ? BLUE : GREY },
      { label: 'How much stronger', value: `${num(k, 1)} times` },
    ];
  }

  deeper(_app: App, b: Binding[]): HTMLElement[] {
    return [
      para('Each pull is an acceleration, a = GM/d², whatever the spacecraft weighs.', 'formula'),
      liveTable(() => {
        const { earth, moon } = pulls(this.km);
        return [
          ['Pull of the Earth', `${num(earth, 2)} mm/s²`],
          ['Pull of the Moon', `${num(moon, 2)} mm/s²`],
          ['They are equal at', farKm(equalPull(), 100)],
        ];
      }, b),
      para(`GM is ${num(GM_EARTH, 1)} km³/s² for the Earth and ${num(GM_MOON, 1)} km³/s² for the Moon. The spacecraft here is south of the Moon, so its distance from the Earth hardly changes.`),
      para('The stronger pull does not decide who keeps the spacecraft. The Earth pulls the Moon as well, so the two fall together, and what tugs the spacecraft away from the Moon is only the <b>difference</b> between the Earth’s pull on it and on the Moon. That is why the Moon can hold things well beyond the distance above, out to roughly 60,000 km (its Hill radius).'),
      para('The model behind the whole tour is the <b>circular restricted three-body problem</b>: the Earth and the Moon circle their common centre of mass, and the spacecraft is too light to pull back. The full scene behind the <a href="?step=walls&full">last step</a> starts from there.'),
    ];
  }

  override clock(): null {
    return null;
  }

  override frameName(): string {
    return 'Earth and Moon to scale';
  }

  describe(): string {
    const { earth, moon } = pulls(this.km);
    return `The Earth on the left and the Moon far to its right, to scale. A spacecraft sits ${farKm(this.km)} south of the Moon, with a line to each body. The line to the ${earth > moon ? 'Earth' : 'Moon'} is thicker, because that pull is stronger.`;
  }
}

export const pullsStep = () => new Pulls();
