# Drive the Portfolio

Pranay Ratan's portfolio as a planet. Visitors fly a faceted electric roadster around a small Earth with real coastlines and land at the places the work happened: Metro Vancouver, Seattle, North Bay (Ontario), Montréal and Navi Mumbai (India). Each glowing beacon is a resume item. Drive up to one and its card slides in.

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
| `src/car*.js` | The procedural roadster: faceted body, shader-drawn glass and light bars, wheels, pop-up wing, thrusters. |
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
