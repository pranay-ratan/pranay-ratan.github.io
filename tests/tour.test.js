import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTour, stepTour, skipStop, tourView, TOUR_DWELL_SECONDS } from '../src/tour.js';
import { TOUR_STOPS, LANDMARKS, HUBS } from '../src/data.js';
import { latLonToVec, chartFrame, headingVec } from '../src/geo.js';
import { createCarState, stepCar, autopilotDriveInput } from '../src/physics.js';

const STOPS = Object.freeze(['a', 'b', 'c']);

test('a tour starts by travelling to its first stop', () => {
  const tour = startTour(STOPS);
  assert.equal(tour.stops[tour.index], 'a');
  assert.equal(tour.phase, 'travel');
});

test('arriving starts the dwell, and the dwell leads to the next stop', () => {
  const parked = stepTour(startTour(STOPS), { dt: 0.1, arrived: true, paused: false });
  assert.equal(parked.phase, 'dwell');
  const moving = stepTour(parked, { dt: TOUR_DWELL_SECONDS + 0.1, arrived: true, paused: false });
  assert.equal(moving.index, 1);
  assert.equal(moving.phase, 'travel');
});

test('the dwell clock stops while the visitor reads the resume or menu', () => {
  const parked = stepTour(startTour(STOPS), { dt: 0.1, arrived: true, paused: false });
  assert.equal(stepTour(parked, { dt: 100, arrived: true, paused: true }), parked);
});

test('skipping moves on, and skipping the last stop finishes the tour', () => {
  const last = skipStop(skipStop(startTour(STOPS)));
  assert.equal(last.index, 2);
  assert.equal(skipStop(last).phase, 'done');
});

test('steps never mutate the tour', () => {
  const tour = Object.freeze(startTour(STOPS));
  stepTour(tour, { dt: 1, arrived: true, paused: false });
  assert.equal(tour.phase, 'travel');
});

test('the view reports position and dwell progress', () => {
  const parked = { ...startTour(STOPS), phase: 'dwell', clock: TOUR_DWELL_SECONDS / 2 };
  assert.deepEqual(tourView(parked), { number: 1, total: 3, progress: 0.5, last: false });
});

test('the highlights tour visits real stops, ends on contact and takes under two minutes', () => {
  const place = (id) => {
    const lm = LANDMARKS.find((l) => l.id === id);
    assert.ok(lm, `unknown tour stop ${id}`);
    const hub = HUBS.find((h) => h.id === lm.hub);
    return chartFrame(latLonToVec(hub.lat, hub.lon), lm.at[0], lm.at[1]).position;
  };
  assert.equal(TOUR_STOPS.at(-1), 'contact');
  const start = place('about');
  let car = createCarState(start, headingVec(start, 0));
  let seconds = 0;
  for (const id of TOUR_STOPS) {
    const target = place(id);
    for (let arrived = false; !arrived;) {
      const ap = autopilotDriveInput(car, target);
      arrived = ap.arrived;
      car = stepCar(car, ap.input, 1 / 60);
      seconds += 1 / 60;
      assert.ok(seconds < 200, `stuck on the way to ${id}`);
    }
    seconds += TOUR_DWELL_SECONDS;
  }
  assert.ok(seconds < 120, `tour takes ${seconds.toFixed(0)}s`);
  process.stdout.write(`# tour length ${seconds.toFixed(0)}s\n`);
});
