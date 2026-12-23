import type { ReadoutRow } from '../app/types';
import { YEAR_MPS } from '../physics/staying';
import { num } from '../ui/format';
import { Push } from './push';
import { para, table } from './step';

const to = (id: string, text: string) => `<a href="?step=${id}">${text}</a>`;

/** The year of pushes once more, with the answer to the tour's question. */
class Recap extends Push {
  override id = 'recap';
  override title = 'So, how do you keep a spacecraft near the Moon?';
  override body = [
    'Find a path that nearly stays by itself. Then know where you are well enough to correct it.',
    `<table class="plain">
      <thead><tr><th>What pulls it off</th><th>What brings it back</th></tr></thead>
      <tbody>
        <tr><td>${to('hill', 'No place there is steady')}</td><td>${to('flown', 'A loop that nearly closes')}</td></tr>
        <tr><td>${to('drift', 'Every error keeps growing')}</td><td>${to('push', 'A small push each trip')}</td></tr>
        <tr><td>${to('wheels', 'Its own nudges')}</td><td>The same push</td></tr>
        <tr><td>${to('cloud', 'Nobody knows its exact place')}</td><td>${to('antennas', 'Listening from Earth')}</td></tr>
        <tr><td>${to('late', 'Old news')}</td><td>${to('late', 'Listening until just before the push')}</td></tr>
      </tbody>
    </table>`,
    `All this for ${num(YEAR_MPS, 2)} metres per second in a year.`,
  ];
  override action = '<b>Pick an underlined line</b> to see it again. “Go deeper” in any step has the equations, more controls and the sources.';
  override lead = 'The tour ends here. There is one more thing, if you like.';

  override controls(): HTMLElement[] {
    return [];
  }

  override readout(): ReadoutRow[] {
    return [];
  }

  override deeper(): HTMLElement[] {
    return [
      para('The same story in the words of the field, with the step that has each one:'),
      table(
        ['In the tour', 'Its name', 'What to look at'],
        [
          ['The path', '9:2 near-rectilinear halo orbit', 'stability index 1.32'],
          ['The growing error', 'unstable manifold', 'eigenvalue 2.19 per revolution'],
          ['The cloud', 'state covariance', 'no longer Gaussian after a pass'],
          ['The pushes', 'stationkeeping', 'about 0.84 m/s of Δv a year'],
          ['Braking the wheels', 'desaturation', '83% of the squared cost'],
          ['The best guess', 'Kalman filter', 'data cutoff before the burn'],
          ['Four satellites', 'position fix', 'dilution of precision'],
        ],
      ),
      para('A real mission also has the Sun, the Moon’s oval path, thrusters that fail and other spacecraft to share the antennas with. The study behind these numbers uses the three-body model, in which the loop closes exactly, so its costs show how the causes compare rather than what a flight would need.'),
    ];
  }
}

export const recapStep = () => new Recap();
