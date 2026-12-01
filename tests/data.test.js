import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROFILE, CATEGORIES, HUBS, LANDMARKS, SKILLS, CERTIFICATIONS } from '../src/data.js';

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
  const everything = JSON.stringify({ PROFILE, HUBS, LANDMARKS, SKILLS });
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
  const everything = JSON.stringify({ HUBS, LANDMARKS });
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
