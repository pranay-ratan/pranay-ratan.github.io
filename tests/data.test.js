import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROFILE, CATEGORIES, HUBS, LANDMARKS, SKILLS, CERTIFICATIONS, ROLES, roleForHash } from '../src/data.js';

const MIN_BEACON_SPACING = 40;
const hubById = new Map(HUBS.map((h) => [h.id, h]));

test('every landmark has a unique id, a known hub and a known category', () => {
  const ids = LANDMARKS.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate landmark id');
  for (const lm of LANDMARKS) {
    assert.ok(hubById.has(lm.hub), `${lm.id}: unknown hub ${lm.hub}`);
    assert.ok(CATEGORIES[lm.category], `${lm.id}: unknown category ${lm.category}`);
  }
});

test('every landmark carries the fields the cards and resume render', () => {
  for (const lm of LANDMARKS) {
    for (const key of ['title', 'org', 'where', 'body']) {
      assert.equal(typeof lm[key], 'string', `${lm.id}.${key}`);
    }
    assert.ok(lm.title.length > 0 && lm.body.length > 0, `${lm.id} needs a title and body`);
    assert.equal(typeof lm.date, 'string', `${lm.id}.date`);
    for (const key of ['bullets', 'tags', 'links']) assert.ok(Array.isArray(lm[key]), `${lm.id}.${key}`);
  }
});

test('landmarks sit inside their hub and are not crowded together', () => {
  for (const lm of LANDMARKS) {
    const hub = hubById.get(lm.hub);
    assert.ok(Math.hypot(...lm.at) < hub.radius - 20, `${lm.id} is outside ${hub.id}`);
  }
  for (const a of LANDMARKS) {
    for (const b of LANDMARKS) {
      if (a.id >= b.id || a.hub !== b.hub) continue;
      const d = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]);
      assert.ok(d >= MIN_BEACON_SPACING, `${a.id} and ${b.id} are only ${d.toFixed(1)} units apart`);
    }
  }
});

test('every hub has at least one landmark and exactly one landmark is the start', () => {
  for (const hub of HUBS) assert.ok(LANDMARKS.some((l) => l.hub === hub.id), `${hub.id} has no stops`);
  assert.equal(LANDMARKS.filter((l) => l.id === 'about').length, 1);
});

test('all links are https or mailto', () => {
  const links = [...PROFILE.links, ...LANDMARKS.flatMap((l) => l.links)];
  for (const link of links) {
    assert.ok(/^(https:\/\/|mailto:)/.test(link.url), `bad link ${link.url}`);
    assert.ok(link.label.length > 0);
  }
});

test('no phone number is published anywhere in the site content', () => {
  const everything = JSON.stringify({ PROFILE, HUBS, LANDMARKS, SKILLS, CERTIFICATIONS, ROLES });
  assert.equal(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/.test(everything), false);
});

test('every photo exists on disk and has alt text and a caption', () => {
  const photos = LANDMARKS.flatMap((l) => (l.photos ?? []).map((photo) => ({ id: l.id, ...photo })));
  assert.ok(photos.length > 0, 'expected some photos');
  for (const photo of photos) {
    const path = fileURLToPath(new URL(`../${photo.src}`, import.meta.url));
    assert.ok(existsSync(path), `${photo.id}: missing file ${photo.src}`);
    assert.ok(photo.alt.length > 10, `${photo.id}: photo needs descriptive alt text`);
    assert.ok(photo.caption.length > 0, `${photo.id}: photo needs a caption`);
  }
});

test('the North Bay co-op does not name the rail programme', () => {
  const everything = JSON.stringify({ PROFILE, HUBS, LANDMARKS, SKILLS, CERTIFICATIONS, ROLES });
  assert.equal(/northlander/i.test(everything), false);
});

test('the AWS agent project sits in Montréal and Saykind sits in its own Seattle hub', () => {
  assert.equal(LANDMARKS.find((l) => l.id === 'agent-observability').hub, 'montreal');
  assert.equal(LANDMARKS.find((l) => l.id === 'saykind').hub, 'seattle');
  assert.ok(HUBS.some((h) => h.id === 'seattle' && h.name === 'Seattle'));
});

test('certifications have their own stop listing every certification', () => {
  const stop = LANDMARKS.find((l) => l.id === 'certifications');
  assert.ok(stop, 'missing certifications stop');
  assert.equal(stop.bullets.length, CERTIFICATIONS.length);
  for (const cert of CERTIFICATIONS) {
    assert.ok(cert.name.length > 0 && cert.issuer.length > 0);
    assert.ok(stop.bullets.some((b) => b.includes(cert.name)));
  }
});

test('the driver photo used on the start screen exists', () => {
  assert.ok(existsSync(fileURLToPath(new URL(`../${PROFILE.photo}`, import.meta.url))));
});

// ───────────────────────────── Role-specific resumes ─────────────────────────────

const landmarkById = new Map(LANDMARKS.map((l) => [l.id, l]));
const roleById = new Map(ROLES.map((r) => [r.id, r]));
// These two sections render from CERTIFICATIONS and SKILLS, so their landmarks are never role items.
const LIST_BACKED_SECTIONS = ['certification', 'skills'];
const hasDuplicates = (list) => new Set(list).size !== list.length;
const countSentences = (text) => text.split(/[.!?](?:\s|$)/).filter((part) => part.trim().length > 0).length;

test('the resume offers All, BI / Data Analyst, Data Engineer and ML / AI Engineer views with deep links', () => {
  assert.deepEqual(
    ROLES.map((r) => [r.id, r.label, r.hash]),
    [
      ['all', 'All', '#resume'],
      ['bi', 'BI / Data Analyst', '#resume-bi'],
      ['data-engineer', 'Data Engineer', '#resume-data-engineer'],
      ['ml', 'ML / AI Engineer', '#resume-ml'],
    ],
  );
});

test('every role has a headline and a two to three sentence summary', () => {
  for (const role of ROLES) {
    assert.ok(role.headline.trim().length > 0, `${role.id}: missing headline`);
    assert.ok(role.headline.length <= 90, `${role.id}: headline should be one line`);
    assert.ok(role.summary.trim().length > 0, `${role.id}: missing summary`);
    const sentences = countSentences(role.summary);
    assert.ok(sentences >= 2 && sentences <= 3, `${role.id}: summary has ${sentences} sentences`);
  }
});

test('every role lists at least 4 existing landmarks, without duplicates, in sections it renders', () => {
  for (const role of ROLES) {
    assert.ok(role.items.length >= 4, `${role.id}: needs at least 4 items`);
    assert.equal(hasDuplicates(role.items), false, `${role.id}: duplicate item`);
    assert.equal(hasDuplicates(role.sections), false, `${role.id}: duplicate section`);
    for (const section of role.sections) assert.ok(CATEGORIES[section], `${role.id}: unknown section ${section}`);
    for (const section of LIST_BACKED_SECTIONS) assert.ok(role.sections.includes(section), `${role.id}: missing ${section} section`);
    for (const id of role.items) {
      const lm = landmarkById.get(id);
      assert.ok(lm, `${role.id}: unknown landmark ${id}`);
      assert.ok(role.sections.includes(lm.category), `${role.id}: ${id} is in ${lm.category}, which the role does not render`);
      assert.equal(LIST_BACKED_SECTIONS.includes(lm.category), false, `${role.id}: ${id} renders from its own list, not as an item`);
    }
  }
});

test('every role orders every skill group exactly once, by existing label', () => {
  const labels = SKILLS.map((group) => group.label);
  for (const role of ROLES) {
    assert.equal(hasDuplicates(role.skills), false, `${role.id}: duplicate skill group`);
    for (const label of role.skills) assert.ok(labels.includes(label), `${role.id}: unknown skill group ${label}`);
    assert.equal(role.skills.length, labels.length, `${role.id}: should order every skill group`);
  }
});

test('every role lists existing certifications by id, without duplicates', () => {
  const certIds = CERTIFICATIONS.map((c) => c.id);
  assert.equal(hasDuplicates(certIds), false, 'duplicate certification id');
  for (const role of ROLES) {
    assert.ok(role.certifications.length > 0, `${role.id}: needs a certification`);
    assert.equal(hasDuplicates(role.certifications), false, `${role.id}: duplicate certification`);
    for (const id of role.certifications) assert.ok(certIds.includes(id), `${role.id}: unknown certification ${id}`);
  }
});

test('the All view keeps every resume item, certification and photo', () => {
  const all = roleById.get('all');
  const expected = LANDMARKS.filter((l) => all.sections.includes(l.category) && !LIST_BACKED_SECTIONS.includes(l.category)).map((l) => l.id);
  assert.deepEqual([...all.items].sort(), [...expected].sort());
  for (const category of ['experience', 'community', 'education', 'project', 'hackathon']) {
    assert.ok(all.sections.includes(category), `all: missing ${category}`);
  }
  assert.equal(all.certifications.length, CERTIFICATIONS.length);
  assert.equal(all.showPhotos, true);
  for (const role of ROLES.filter((r) => r.id !== 'all')) assert.equal(role.showPhotos, false, `${role.id}: role views print without photos`);
});

test('each role leads with its most relevant work, certification and skills', () => {
  const bi = roleById.get('bi');
  assert.equal(bi.items[0], 'ontario-northland');
  assert.equal(bi.certifications[0], 'dp-700');
  assert.equal(bi.skills[0], 'Analytics & BI');

  const de = roleById.get('data-engineer');
  assert.deepEqual(de.items.slice(0, 3), ['ontario-northland', 'beedie-ra', 'sfss-vp']);
  assert.ok(de.items.includes('tsx'), 'data engineer should show the PySpark project');
  assert.equal(de.certifications[0], 'dp-700');
  assert.equal(de.skills[0], 'Data Engineering');

  const ml = roleById.get('ml');
  assert.equal(ml.items[0], 'ensc-ra');
  for (const id of ['wellbeing', 'saykind', 'agent-observability', 'sfss-vp']) assert.ok(ml.items.includes(id), `ml: missing ${id}`);
  assert.equal(ml.skills[0], 'AI & LLM');
});

test('role headlines and summaries only use numbers that already appear in the site content', () => {
  const source = JSON.stringify({ PROFILE, LANDMARKS, SKILLS, CERTIFICATIONS });
  for (const role of ROLES) {
    const numbers = `${role.headline} ${role.summary}`.match(/\d[\d,.]*\d|\d/g) ?? [];
    for (const number of numbers) assert.ok(source.includes(number), `${role.id}: "${number}" is not in the site content`);
  }
});

test('roleForHash maps resume deep links to roles and ignores everything else', () => {
  assert.equal(roleForHash('#resume').id, 'all');
  assert.equal(roleForHash('#resume-bi').id, 'bi');
  assert.equal(roleForHash('#resume-data-engineer').id, 'data-engineer');
  assert.equal(roleForHash('#resume-ml').id, 'ml');
  for (const hash of ['', '#', '#resume-unknown', '#RESUME-BI ', undefined, null]) assert.equal(roleForHash(hash), null, `hash ${hash}`);
});

test('the about stop carries no photos', () => {
  const about = landmarkById.get('about');
  assert.equal('photos' in about, false);
  const everything = JSON.stringify({ PROFILE, LANDMARKS });
  for (const file of ['photos/snow.jpg', 'photos/plane.jpg']) assert.equal(everything.includes(file), false, `${file} is still referenced`);
});
