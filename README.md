# Drive the Portfolio

[![test](https://github.com/pranay-ratan/pranay-ratan.github.io/actions/workflows/test.yml/badge.svg)](https://github.com/pranay-ratan/pranay-ratan.github.io/actions/workflows/test.yml)

**[pranay-ratan.github.io](https://pranay-ratan.github.io/)** · [start the 90-second tour](https://pranay-ratan.github.io/#tour) · [read it as a resume](https://pranay-ratan.github.io/#resume)

Pranay Ratan's portfolio as a planet. Fly a roadster around a small Earth and land where the work happened: Metro Vancouver, Seattle, North Bay, Montréal and Navi Mumbai.

![X-ray mode: the finished picture on the left, the same scene as raw geometry on the right, with the autopilot's predicted path](docs/xray.jpg)

*Press **X** while driving. The right half is the live scene as raw geometry, and the amber line is the autopilot's future, computed by running the real physics ahead of the car.*

## What is interesting in here

- **One model file and no build step.** Everything is made by code except the driver (see [Credits](#credits)). The car body is lofted from character lines, cities are planned by code (road network, lots, sightlines, monument sites), the mountains are a height function ([`src/terrain.js`](src/terrain.js)), and the planet is a shader over public coastline data. The browser runs the source as written.
- **SFU, modelled.** The drive starts outside the Academic Quadrangle. Convocation Mall has a space-frame roof you can drive under, and the Student Union Building's stair climbs behind its glass front ([`src/campus.js`](src/campus.js)).
- **Six rendering techniques, all from code.**
  Instancing draws cities, forests, traffic and a field of grass that recycles its 6,084 tufts around the car ([`src/grass.js`](src/grass.js)). Normal and roughness maps are derived from generated height fields ([`src/surfaces.js`](src/surfaces.js)). Wet roads mirror the scene in the plane touching the ground under the car ([`src/reflections.js`](src/reflections.js)). Lamps and headlights cast visible cones ([`src/volumes.js`](src/volumes.js)), and one final pass adds sun shafts and a grade that changes with the city ([`src/grade.js`](src/grade.js)). Neon, windows and lights bloom.
- **Physics on a sphere, as pure functions.** The car's state is a unit position and a unit tangent, moved along great circles ([`src/physics.js`](src/physics.js), [`src/geo.js`](src/geo.js)). There is no flat map underneath and no special case at the poles. Because a step never mutates its input, the same code drives the car, predicts its path in X-ray mode and runs in the tests.
- **An autopilot that flies a profile.** It takes off, cruises at a height that suits the distance, glides down with look-ahead braking and stays above rooftops on its path. Tests fly whole trips and check for smooth acceleration, a soft landing and zero contact with a tower placed in the way.
- **Your phone as the steering wheel.** Scan a code and tilt to steer over a WebRTC data channel. Every message is validated and clamped before it reaches the car ([`src/remote-protocol.js`](src/remote-protocol.js)).
- **It degrades.** Render scale follows the frame rate, a missing coastline file leaves an ocean planet, and without WebGL you get the full resume.

## Controls

- **X-ray:** X
- **Drive:** W A S D or the arrow keys · **Boost:** Shift
- **Fly:** F, then Space / C to climb and descend. The higher you go, the faster you travel, all the way to orbit.
- **Highlights tour:** T, or the start-screen button. Five stops in about 90 seconds, ending on the contact card. `/#tour` starts it from a link; `TOUR_STOPS` in `src/data.js` sets the route.
- **Autopilot:** M opens Destinations. Pick one and the car flies there, anywhere on the planet.
- **Resume:** R, or the "Just show me the resume" button. Linking to `/#resume` opens straight to the plain resume (good for recruiters).
- **Phone:** on-screen joystick plus FLY and boost buttons.
- **No WebGL?** It falls back to the plain resume automatically.

The sun is fixed so each place has its own mood: golden hour in Vancouver, night in North Bay, morning in Navi Mumbai.

## Edit your content

Everything lives in [`src/data.js`](src/data.js):

- `HUBS` are the real places (latitude/longitude of the hub's centre, set slightly inland so stops sit on land).
- `LANDMARKS` are the stops. Each belongs to a hub and sits at `at: [east, north]` units from that hub's centre (1 unit is about 4 km). It carries `title`, `org`, `date`, `where`, `body`, `bullets`, `tags`, `links` and optional `photos` (`src`, `alt`, `caption`; image files live in `photos/`).
- `SKILLS` feeds the Toolbox stop and the resume's skills section.

Add an entry and a new beacon, road, destination and resume item appear automatically. `npm test` checks that stops are not crowded, links are valid and no phone number is published.

## How it is built

No build step. three.js loads from jsDelivr, and the coastlines come from the public `world-atlas` dataset at runtime.

| File | What it does |
| --- | --- |
| `src/geo.js`, `src/physics.js` | Pure sphere math and car physics (great-circle driving, altitude-scaled flight, autopilot). Unit-tested. |
| `src/earth.js`, `src/topo.js` | Load coastlines, paint the globe's data texture, answer "is this land?". |
| `src/shaders.js`, `src/planet.js` | Ground, ocean, city lights, sky, atmosphere, clouds, lighting and car reflections. |
| `src/districts.js`, `src/landmarks.js` | Roads, skylines, trees and lamps for each hub; beacons and labels. |
| `src/car*.js` | The procedural roadster: faceted body, pearl paint, tinted see-through glass, drilled brakes, pop-up wing, thrusters. |
| `src/driver*.js`, `models/driver.glb` | The driver: walk, entry and seated poses solved with inverse kinematics; hair and glasses built in code. |
| `scripts/build-driver.py` | Builds the driver's model and its measurements from MakeHuman's assets. |
| `src/hud.js`, `src/controls.js`, `src/main.js` | HUD and mini-globe, input, and the main loop. |

`lab.html` is a developer page that shows the car alone from several angles (`?view=N`, `?fly=1`, `?night=1`). Adding `?debug` to the main page exposes `portfolioDebug.teleport(lat, lon, altitude, bearing)` in the console.

## Run locally

```bash
python3 -m http.server 5173
```

Then open http://localhost:5173.

## Tests

```bash
npm test
```

These cover the sphere math, the car physics and collisions, the autopilot (including a simulated flight from Vancouver to Navi Mumbai that must land there), the coastline decoder and the content rules.

Before committing a change to `src/` or `styles.css`, run `npm run stamp`. It versions the script links so visitors never get a new page with old cached scripts; a test fails if you forget.

## Deploy (GitHub Pages)

1. Create a repo named `pranay-ratan.github.io` (or any name).
2. Push this folder to it.
3. On GitHub, open Settings → Pages → Deploy from branch → `main` / root.

The site goes live at `https://pranay-ratan.github.io` (or `https://pranay-ratan.github.io/<repo>/`).

## Credits

The driver's body, clothes and skin start from [MakeHuman](https://github.com/makehumancommunity/makehuman) assets, released under CC0. `scripts/build-driver.py` shapes, dresses, poses and compresses them into one file.
