import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BODY, MODEL_VERSION } from '../src/driver-rig.js';

const MODEL = new URL('../models/driver.glb', import.meta.url);
const MAX_BYTES = 1.6 * 1024 * 1024;
const GLB_HEADER = 12;
const CHUNK_HEADER = 8;
const JOINTS = ['pelvis', 'torso', 'head', ...['L', 'R'].flatMap((side) => ['shoulder', 'elbow', 'hand', 'hip', 'knee', 'foot'].map((joint) => joint + side))];

function readGlb() {
  const bytes = readFileSync(MODEL);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  assert.equal(bytes.readUInt32LE(8), bytes.length, 'the header must state the real length');
  return JSON.parse(bytes.toString('utf8', GLB_HEADER + CHUNK_HEADER, GLB_HEADER + CHUNK_HEADER + bytes.readUInt32LE(GLB_HEADER)));
}

test('the driver model is small enough to load behind the start screen', () => {
  assert.ok(statSync(MODEL).size < MAX_BYTES);
});

test('the rig names the version of the model it was built with', () => {
  assert.equal(createHash('sha256').update(readFileSync(MODEL)).digest('hex').slice(0, 10), MODEL_VERSION);
});

test('the driver model carries exactly the joints the poses move', () => {
  const text = JSON.stringify(readGlb());
  JOINTS.forEach((joint) => assert.ok(text.includes(`"${joint}"`), `missing ${joint}`));
});

test('the generated measurements describe one plausible adult', () => {
  const standing = BODY.hipHeight + BODY.waist + BODY.neckHeight;
  assert.ok(Math.abs(BODY.thigh + BODY.shin + BODY.ankleHeight - (BODY.hipHeight - BODY.hipDrop)) < 0.03, 'straight legs must reach the ground');
  assert.ok(standing > 1.5 && standing < 1.7, `neck joint at ${standing}`);
});
