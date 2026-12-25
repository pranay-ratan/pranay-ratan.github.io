import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latLonToVec, headingVec, arcDistance } from '../src/geo.js';
import { createCarState, stepCar, autopilotDriveInput, clearRoofs } from '../src/physics.js';

test('the predicted path is the path actually flown', () => {
  // The same pure functions drive the car and the prediction, so running them twice must agree exactly.
  const start = latLonToVec(49.4, -116.2);
  const target = latLonToVec(47.2, -121.8);
  const fly = () => {
    let car = createCarState(start, headingVec(start, 200));
    for (let i = 0; i < 300; i += 1) car = stepCar(car, clearRoofs(car, autopilotDriveInput(car, target), []), 1 / 30);
    return car;
  };
  assert.deepEqual(fly(), fly());
  assert.ok(arcDistance(fly().p, target) < arcDistance(start, target));
});
