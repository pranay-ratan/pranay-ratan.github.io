// Times each phase of starting up. The X-ray panel shows the result, so the numbers there are always real.

const phases = [];

/** Run `task`, record how long it took under `name`, and pass its result through. Works for promises too. */
export function timed(name, task) {
  const start = performance.now();
  const done = (result) => { phases.push(Object.freeze({ name, ms: performance.now() - start })); return result; };
  const result = task();
  return result instanceof Promise ? result.then(done) : done(result);
}

/** @returns {ReadonlyArray<{name:string, ms:number}>} */
export const bootPhases = () => [...phases];
