// HUD: speedometer, mini-globe, landmark card, destination menu and the plain resume view.
import { vec, vecToLatLon, arcDistance, KM_PER_UNIT } from './geo.js';
import { ROLES, CERTIFICATIONS, roleForHash } from './data.js';

const SPEED_TO_KMH = 3.2;
const ORBIT_ALTITUDE = 420;
const SHOW_RESUME_CLASS = 'show-resume';
const DEFAULT_ROLE = ROLES[0];

/** Create an element with class and text, safely (no innerHTML with data). */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function linkList(links) {
  const wrap = el('div', 'card-links');
  links.forEach((l) => {
    const a = el('a', 'btn btn-ghost', `${l.label} ↗`);
    a.href = l.url;
    if (!l.url.startsWith('mailto:')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    wrap.append(a);
  });
  return wrap;
}

function tagList(tags) {
  const wrap = el('div', 'tags');
  tags.forEach((t) => wrap.append(el('span', 'tag', t)));
  return wrap;
}

function bulletList(bullets) {
  const list = el('ul', 'bullets');
  bullets.forEach((b) => list.append(el('li', null, b)));
  return list;
}

const metaLine = (lm) => [lm.org, lm.date].filter(Boolean).join('\u00a0· ');

/** Photo strip: one large photo, or a swipeable row when there are several. */
function photoStrip(photos, className) {
  const strip = el('div', `${className}${photos.length > 1 ? ' is-multi' : ''}`);
  photos.forEach((photo) => {
    const figure = el('figure', 'photo');
    const img = el('img');
    img.src = photo.src;
    img.alt = photo.alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    figure.append(img, el('figcaption', null, photo.caption));
    strip.append(figure);
  });
  return strip;
}

function fillCard(card, lm, category) {
  card.replaceChildren(
    el('div', 'card-kicker', `${category.label} · ${lm.where}`),
    el('h2', 'card-title', lm.title),
    el('div', 'card-sub', metaLine(lm)),
    ...(lm.photos?.length ? [photoStrip(lm.photos, 'card-photos')] : []),
    el('p', 'card-body', lm.body),
    ...(lm.bullets.length ? [bulletList(lm.bullets)] : []),
    ...(lm.tags.length ? [tagList(lm.tags)] : []),
    ...(lm.links.length ? [linkList(lm.links)] : []),
  );
  card.style.setProperty('--c', category.color);
  card.scrollTop = 0;
}

// ───────────────────────────── Resume view ─────────────────────────────

/** A web address as it should read on paper: no scheme, no trailing slash. */
const printableUrl = (url) => url.replace(/^(https?:\/\/(www\.)?|mailto:)/, '').replace(/\/$/, '');

/** Links for the resume. `data-print` carries the readable address that the print stylesheet shows. */
function resumeLinks(links, className) {
  const wrap = el('div', className);
  links.forEach((l) => {
    const a = el('a', 'resume-link', l.label);
    a.href = l.url;
    a.dataset.print = printableUrl(l.url);
    if (!l.url.startsWith('mailto:')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    wrap.append(a);
  });
  return wrap;
}

function resumeHeader(profile) {
  const header = el('header', 'resume-head');
  if (profile.photo) {
    const avatar = el('img', 'resume-avatar');
    avatar.src = profile.photo;
    avatar.alt = profile.name;
    header.append(avatar);
  }
  const identity = el('div', 'resume-identity');
  identity.append(el('h1', null, profile.name), el('p', 'resume-loc', profile.location), resumeLinks(profile.links, 'resume-contact'));
  header.append(identity);
  return header;
}

/** Role buttons plus the print button. Returns the bar and a function that marks the selected role. */
function resumeToolbar(onSelect) {
  const bar = el('div', 'resume-toolbar');
  const group = el('div', 'role-tabs');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Tailor this resume for a role');
  group.append(el('span', 'role-tabs-label', 'Tailored for'));
  const buttons = ROLES.map((role) => {
    const button = el('button', 'role-tab', role.label);
    button.type = 'button';
    button.addEventListener('click', () => onSelect(role));
    group.append(button);
    return { role, button };
  });
  const print = el('button', 'btn btn-chip resume-print', 'Print / Save as PDF');
  print.type = 'button';
  print.addEventListener('click', () => window.print());
  bar.append(group, print);
  const markSelected = (selected) => buttons.forEach(({ role, button }) => {
    button.setAttribute('aria-pressed', String(role.id === selected.id));
  });
  return { bar, markSelected };
}

function resumeItem(lm, showPhotos) {
  const item = el('article', `resume-item${lm.bullets.length ? ' has-bullets' : ''}`);
  item.dataset.category = lm.category;
  const head = el('div', 'resume-item-head');
  head.append(el('h3', null, lm.title));
  if (lm.date) head.append(el('span', 'resume-date', lm.date));
  const org = el('div', 'resume-item-org');
  org.append(el('span', 'resume-org', lm.org));
  if (lm.where) org.append(el('span', 'resume-where', lm.where));
  item.append(head, org, el('p', 'resume-item-body', lm.body));
  if (lm.bullets.length) item.append(bulletList(lm.bullets));
  if (showPhotos && lm.photos?.length) item.append(photoStrip(lm.photos, 'resume-photos'));
  if (lm.tags.length) item.append(tagList(lm.tags));
  if (lm.links.length) item.append(resumeLinks(lm.links, 'resume-links'));
  return item;
}

/** The role's certifications, in the role's order, one compact row each. */
function certificationRows(role, landmarks) {
  const rows = role.certifications
    .map((id) => CERTIFICATIONS.find((cert) => cert.id === id))
    .filter(Boolean)
    .map((cert) => {
      const row = el('div', 'cert-row');
      row.append(el('span', 'cert-name', cert.name), el('span', 'cert-issuer', cert.issuer));
      if (cert.date) row.append(el('span', 'resume-date', cert.date));
      return row;
    });
  const stop = landmarks.find((lm) => lm.category === 'certification');
  return rows.length && stop?.links.length ? [...rows, resumeLinks(stop.links, 'resume-links')] : rows;
}

/** Skill groups in the role's order of relevance. */
function skillRows(role, skills) {
  return role.skills
    .map((label) => skills.find((group) => group.label === label))
    .filter(Boolean)
    .map((group) => {
      const row = el('div', 'skill-row');
      row.append(el('h3', null, group.label), tagList(group.items));
      return row;
    });
}

/** The sections of one role view, in the role's order. Empty sections are left out. */
function resumeSections(role, { landmarks, categories, skills }) {
  const picked = role.items.map((id) => landmarks.find((lm) => lm.id === id)).filter(Boolean);
  const childrenFor = (key) => {
    if (key === 'certification') return certificationRows(role, landmarks);
    if (key === 'skills') return skillRows(role, skills);
    return picked.filter((lm) => lm.category === key).map((lm) => resumeItem(lm, role.showPhotos));
  };
  return role.sections.flatMap((key) => {
    const children = childrenFor(key);
    if (!children.length) return [];
    const section = el('section', 'resume-section');
    section.dataset.section = key;
    section.style.setProperty('--c', categories[key].color);
    section.append(el('h2', null, categories[key].plural), ...children);
    return [section];
  });
}

/** While printing, name the document after the person and role so a saved PDF gets a useful file name. */
function bindPrintTitle(profile, currentRole) {
  let screenTitle = null;
  window.addEventListener('beforeprint', () => {
    const role = currentRole();
    screenTitle = document.title;
    document.title = [profile.name, 'Resume', role.id === DEFAULT_ROLE.id ? '' : role.label].filter(Boolean).join(' · ');
  });
  window.addEventListener('afterprint', () => {
    if (screenTitle === null) return;
    document.title = screenTitle;
    screenTitle = null;
  });
}

/**
 * Fill the plain resume view. Runs even without WebGL, so it never depends on the 3D scene.
 * Role views come from ROLES in data.js. Deep links: `#resume` (all), `#resume-bi`, `#resume-data-engineer`, `#resume-ml`.
 */
export function buildResume(root, { landmarks, categories, profile, skills }) {
  let current = DEFAULT_ROLE;
  const headline = el('p', 'resume-headline');
  const summary = el('p', 'resume-summary');
  const intro = el('div', 'resume-intro');
  intro.setAttribute('aria-live', 'polite');
  intro.append(headline, summary);
  const sections = el('div', 'resume-sections');

  const show = (role) => {
    current = role;
    root.dataset.role = role.id;
    markSelected(role);
    headline.textContent = role.headline;
    summary.textContent = role.summary;
    sections.replaceChildren(...resumeSections(role, { landmarks, categories, skills }));
  };
  const { bar, markSelected } = resumeToolbar((role) => {
    show(role);
    history.replaceState(null, '', role.hash);
  });
  /** Open the resume on the linked role. main.js only knows `#resume`, so the role links open it from here. */
  const openFromHash = () => {
    const role = roleForHash(location.hash);
    if (!role) return;
    show(role);
    document.body.classList.add(SHOW_RESUME_CLASS);
  };

  root.replaceChildren(resumeHeader(profile), bar, intro, sections);
  show(DEFAULT_ROLE);
  openFromHash();
  window.addEventListener('hashchange', openFromHash);
  bindPrintTitle(profile, () => current);
}

function formatAltitude(alt) {
  const metres = alt * (1 + alt / 8);
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(metres < 10000 ? 1 : 0)} km`;
}

function formatCoords(p) {
  const { lat, lon } = vecToLatLon(p);
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
}

/**
 * @param {{ landmarks: ReadonlyArray<any>, hubs: ReadonlyArray<any>, categories: Record<string,any>,
 *           miniRings: Float32Array[], onNavigate: (id:string) => void }} opts
 */
export function createHud({ landmarks, hubs, categories, miniRings, onNavigate }) {
  const $ = (id) => document.getElementById(id);
  const speedEl = $('speed');
  const altEl = $('alt');
  const modeEl = $('mode');
  const card = $('card');
  const navStatus = $('nav-status');
  const coordsEl = $('coords');
  const whereEl = $('where');
  const mini = /** @type {HTMLCanvasElement} */ ($('minimap'));
  const ctx = mini.getContext('2d');
  let currentCardId = null;
  let frame = 0;
  const scratch = new Float32Array(Math.max(2, ...miniRings.map((ring) => (ring.length / 3) * 2)));

  const destList = $('dest-list');
  hubs.forEach((hub) => {
    const heading = el('div', 'dest-hub');
    heading.append(el('span', 'dest-hub-name', hub.name), el('span', 'dest-hub-region', hub.region));
    destList.append(heading);
    landmarks.filter((lm) => lm.hub === hub.id).forEach((lm) => {
      const b = el('button', 'dest');
      b.type = 'button';
      b.style.setProperty('--c', categories[lm.category].color);
      const text = el('span', 'dest-text');
      text.append(el('span', 'dest-title', lm.title), el('span', 'dest-org', lm.org));
      b.append(el('span', 'dest-dot'), text, el('span', 'dest-cat', categories[lm.category].label));
      b.addEventListener('click', () => onNavigate(lm.id));
      destList.append(b);
    });
  });

  function showCard(lm) {
    if ((lm?.id ?? null) === currentCardId) return;
    currentCardId = lm?.id ?? null;
    if (!lm) { card.classList.remove('is-open'); return; }
    fillCard(card, lm, categories[lm.category]);
    card.classList.add('is-open');
  }

  /** Orthographic globe centred on the car with its heading pointing up. */
  function drawGlobe(car, activeId, targetId) {
    const size = mini.width;
    const half = size / 2;
    const zoom = Math.min(6, Math.max(1, 6 / (1 + car.alt / 110)));
    const right = vec.cross(car.f, car.p);
    const project = (x, y, z) => {
      const px = x * right[0] + y * right[1] + z * right[2];
      const py = x * car.f[0] + y * car.f[1] + z * car.f[2];
      const pz = x * car.p[0] + y * car.p[1] + z * car.p[2];
      if (pz >= 0) return [half + px * half * zoom, half - py * half * zoom, true];
      const len = Math.hypot(px, py) || 1; // behind the horizon: pin to the limb
      return [half + (px / len) * half * zoom, half - (py / len) * half * zoom, false];
    };
    ctx.save();
    ctx.clearRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#0a0c10';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#262a31';
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = 0.8;
    // Each coastline is filled on its own so rings that wrap behind the horizon cannot cancel others out.
    // Points are projected into one reused buffer to avoid allocating thousands of arrays per frame.
    for (const ring of miniRings) {
      const count = ring.length / 3;
      let visible = 0;
      for (let i = 0; i < count; i += 1) {
        const x = ring[i * 3];
        const y = ring[i * 3 + 1];
        const z = ring[i * 3 + 2];
        const px = x * right[0] + y * right[1] + z * right[2];
        const py = x * car.f[0] + y * car.f[1] + z * car.f[2];
        const front = x * car.p[0] + y * car.p[1] + z * car.p[2] >= 0;
        const k = front ? 1 : 1 / (Math.hypot(px, py) || 1); // behind the horizon: pin to the limb
        scratch[i * 2] = half + px * k * half * zoom;
        scratch[i * 2 + 1] = half - py * k * half * zoom;
        if (front) visible += 1;
      }
      if (visible < 2) continue;
      ctx.beginPath();
      ctx.moveTo(scratch[0], scratch[1]);
      for (let i = 1; i < count; i += 1) ctx.lineTo(scratch[i * 2], scratch[i * 2 + 1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    const dot = (p, radius, color) => {
      const q = project(p[0], p[1], p[2]);
      if (!q[2]) return;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(q[0], q[1], radius, 0, Math.PI * 2);
      ctx.fill();
    };
    hubs.forEach((hub) => dot(hub.p, zoom > 2.5 ? 0 : 4.5, '#ffffff'));
    if (zoom > 2.5) {
      landmarks.forEach((lm) => dot(lm.p, lm.id === activeId || lm.id === targetId ? 5 : 3, categories[lm.category].color));
    }
    ctx.restore();
    ctx.fillStyle = '#ff2a3a';
    ctx.beginPath();
    ctx.moveTo(half, half - 9);
    ctx.lineTo(half + 6, half + 7);
    ctx.lineTo(half, half + 3);
    ctx.lineTo(half - 6, half + 7);
    ctx.closePath();
    ctx.fill();
  }

  return {
    showCard,
    /**
     * Per-frame HUD refresh.
     * @param {{p:number[], f:number[], alt:number, speed:number, flying:boolean}} car
     * @param {{ activeId: string|null, autopilotTarget: string|null, hovering: boolean, overLand: boolean }} info
     */
    update(car, { activeId, autopilotTarget, hovering, overLand }) {
      speedEl.textContent = Math.round(Math.abs(car.speed) * SPEED_TO_KMH).toLocaleString('en-US');
      altEl.textContent = formatAltitude(car.alt);
      const mode = car.alt > ORBIT_ALTITUDE ? 'ORBIT' : car.flying ? 'FLIGHT' : hovering ? 'HOVER' : car.speed < -0.5 ? 'R' : 'D';
      modeEl.textContent = mode;
      modeEl.classList.toggle('is-flying', mode !== 'D' && mode !== 'R');
      document.body.classList.toggle('is-flying', car.flying);
      const target = landmarks.find((l) => l.id === autopilotTarget);
      navStatus.textContent = target ? `Autopilot → ${target.title}` : '';
      navStatus.classList.toggle('is-on', Boolean(target));
      frame += 1;
      if (frame % 2) return;
      coordsEl.textContent = formatCoords(car.p);
      const nearest = hubs.reduce((best, hub) => {
        const d = arcDistance(car.p, hub.p);
        return d < best.d ? { hub, d } : best;
      }, { hub: null, d: Infinity });
      whereEl.textContent = nearest.d < nearest.hub.radius
        ? `${nearest.hub.name}, ${nearest.hub.region}`
        : `${overLand ? 'Over land' : 'Over water'} · ${Math.round((nearest.d * KM_PER_UNIT) / 10) * 10} km to ${nearest.hub.name}`;
      drawGlobe(car, activeId, autopilotTarget);
    },
  };
}
