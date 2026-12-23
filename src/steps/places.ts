import * as THREE from 'three';
import type { App } from '../app/App';
import type { ReadoutRow } from '../app/types';
import { fromDays, toKm } from '../physics/cr3bp';
import { inPlace, letGo, L2_KM, LP, REST_DAYS, restingGrid, type Path } from '../physics/tour';
import { Dots } from '../scene/dots';
import { S } from '../scene/Scene';
import { h } from '../ui/dom';
import { num } from '../ui/format';
import type { Binding } from '../ui/widgets';
import { at, CRAFT, DEG, EARTH, farKm, MOON, OM, para, StepBase, table, type Add } from './step';

const EVERY = 0.1;
const starts = restingGrid();
let flights: Path[] | null = null;

/** Many spacecraft at rest beside the Moon are let go. Only those on five places stay. */
class Places extends StepBase {
  id = 'places';
  title = 'Five places that keep pace';
  body = [
    `Here are ${num(starts.length + 5)} spacecraft. Each starts out keeping pace with the Moon, once round the Earth in 27 days. So in this view they all stand still at first. Then we let them go, engines off.`,
    'Almost all slide away. The Earth catches some, the Moon others, and many are swept off.',
    'Five never move. There the two pulls together are just right to keep a spacecraft in step with the Moon. These are the <b>Lagrange points</b>, L1 to L5.',
  ];
  action = '<b>Let them go again</b> and watch which five dots stay where they are.';
  lead = 'So put a spacecraft on one of the five, and the job is done?';
  limits = `All of them start in the plane of the Moon’s path, ${farKm(toKm(0.1), 100)} apart. Along the Moon’s own circle the dots leave slowly, because they go round the Earth at nearly the Moon’s speed anyway. The five stay for ever only in this model: the Sun’s pull is left out.`;
  sources = [OM];
  protected override pace = 1.5;
  protected override wait = 1.5;

  private dots!: Dots;
  private readonly five = LP.map((p) => at(p.pos));

  protected build(app: App, add: Add): void {
    flights ??= letGo(starts, REST_DAYS, EVERY);
    app.tLimit = fromDays(REST_DAYS);
    app.scene.showStars(false);
    this.dots = add(new Dots(starts.length + 5, this.small ? 3.4 : 7));
    app.scene.labels.add('Earth', () => EARTH, '', { place: 'below', radius: () => 1.7 });
    app.scene.labels.add('Moon', () => MOON, '', { place: 'below', radius: () => 0.5 });
    LP.forEach((p, i) => app.scene.labels.add(p.name, () => (app.days > 9 ? this.five[i]! : null), 'craft', { place: 'above', gap: 10 }));
    this.note(SCALE);
  }

  protected frameView(duration = 1.8): void {
    this.fit(Array.from({ length: 24 }, (_, i) => new THREE.Vector3(124 * Math.cos((i * Math.PI) / 12), 0, 112 * Math.sin((i * Math.PI) / 12))), 0, 58 * DEG, { duration, margin: 1.04 });
  }

  protected update(app: App): void {
    this.note(app.days < REST_DAYS - 1e-6 ? SCALE : `The run ends here, after ${num(REST_DAYS)} days. Let them go again to see it once more.`);
    const k = Math.min(app.days, REST_DAYS) / EVERY;
    const i0 = Math.floor(k);
    const a = k - i0;
    let n = 0;
    for (const f of flights!) {
      if (i0 >= f.n) continue; // it has landed
      const i1 = Math.min(f.n - 1, i0 + 1);
      const p = f.points;
      const x = p[3 * i0]! + a * (p[3 * i1]! - p[3 * i0]!);
      const y = p[3 * i0 + 1]! + a * (p[3 * i1 + 1]! - p[3 * i0 + 1]!);
      const moved = Math.hypot(x - p[0]!, y - p[1]!);
      this.dots.put(n++, x * S, 0, -y * S, tint.set(GREY), 0.28 + 0.6 * Math.exp(-moved / 0.12));
    }
    const mark = Math.min(1, Math.max(0, (app.days - 5) / 3));
    for (const p of this.five) this.dots.put(n++, p.x, p.y, p.z, tint.set(GREY).lerp(gold, mark), 0.9);
    this.dots.draw(n);
  }

  /** How many are still in their places? */
  private staying(app: App): number {
    const i = Math.round(Math.min(app.days, REST_DAYS) / EVERY);
    return 5 + flights!.filter((f) => inPlace(f, i)).length;
  }

  override controls(): HTMLElement[] {
    return [h('button', { type: 'button', class: 'btn do', onclick: () => this.replay() }, 'Let them go again')];
  }

  override readout(app: App): ReadoutRow[] {
    return [
      { label: 'Days since letting go', value: num(Math.min(app.days, REST_DAYS), 0) },
      { label: 'Still in their places', value: `${num(this.staying(app))} of ${num(starts.length + 5)}`, color: CRAFT },
    ];
  }

  deeper(_app: App, _b: Binding[]): HTMLElement[] {
    return [
      para('These are the equilibria of the rotating frame, where ∇U = 0. Three lie on the Earth-Moon line. The other two make equal-sided triangles with the Earth and the Moon.'),
      table(
        ['', 'From the Moon', 'From the Earth', 'Jacobi constant'],
        LP.map((p) => {
          const d = (x: number) => farKm(toKm(Math.hypot(p.pos[0] - x, p.pos[1])), 100);
          return [p.name, d(MOON.x / S), d(EARTH.x / S), num(p.C, 4)];
        }),
      ),
      para(`L2 lies ${farKm(L2_KM, 100)} beyond the Moon. “In its place” means within 10,000 km of the start. The five are drawn at their exact positions and the others are integrated.`),
      para('The Jacobi constant is the energy of the turning frame. It also says which regions a spacecraft can reach: see the <a href="?step=walls">walls in the last step</a>.'),
    ];
  }

  describe(app: App): string {
    return `The Earth in the middle and the Moon to its right, seen from above in the view that turns with the Moon. ${num(starts.length + 5)} spacecraft were let go from rest; after ${num(app.days)} days ${num(this.staying(app))} are still in their places. The five that never move are the Lagrange points: three on the line through the Earth and the Moon, and two that form triangles with them.`;
  }
}

const SCALE = 'True distances. Every dot is a spacecraft; they are far too light to disturb each other.';
const GREY = '#aeb6bb';
const gold = new THREE.Color(CRAFT);
const tint = new THREE.Color();

export const placesStep = () => new Places();
