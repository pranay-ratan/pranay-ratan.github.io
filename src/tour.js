// The highlights tour: autopilot from stop to stop, pausing at each card. Pure state, no DOM or three.js.

export const TOUR_DWELL_SECONDS = 9;

/** @typedef {{stops:ReadonlyArray<string>, index:number, phase:'travel'|'dwell'|'done', clock:number}} Tour */

/** @param {ReadonlyArray<string>} stops landmark ids in visiting order @returns {Tour} */
export function startTour(stops) {
  return { stops, index: 0, phase: 'travel', clock: 0 };
}

/** Leave the current stop for the next one, or finish. @param {Readonly<Tour>} tour @returns {Tour} */
export function skipStop(tour) {
  const index = tour.index + 1;
  return index < tour.stops.length ? { ...tour, index, phase: 'travel', clock: 0 } : { ...tour, phase: 'done', clock: 0 };
}

/**
 * @param {Readonly<Tour>} tour
 * @param {{dt:number, arrived:boolean, paused:boolean}} step paused = an overlay is open
 * @returns {Tour}
 */
export function stepTour(tour, { dt, arrived, paused }) {
  if (paused || tour.phase === 'done') return tour;
  if (tour.phase === 'travel') return arrived ? { ...tour, phase: 'dwell', clock: 0 } : tour;
  const clock = tour.clock + dt;
  return clock >= TOUR_DWELL_SECONDS ? skipStop(tour) : { ...tour, clock };
}

/** What the tour bar shows. @param {Readonly<Tour>} tour */
export function tourView(tour) {
  return {
    number: tour.index + 1,
    total: tour.stops.length,
    progress: tour.phase === 'dwell' ? tour.clock / TOUR_DWELL_SECONDS : 0,
    last: tour.index === tour.stops.length - 1,
  };
}
