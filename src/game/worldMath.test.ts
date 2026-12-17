import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WATER_LEVEL,
  WORLD_RADIUS,
  POND_CENTER,
  LANDMARKS,
  groundHeightAt,
  walkableHeightAt,
  getPierFloorHeight,
  normalizeJoystickInput,
  clampPitch,
  resolvePlayerPosition,
  findNewlyDiscoveredLandmarks,
  getCardinalDirection,
  createSeededRandom,
} from './worldMath';

test('pond center lies below water level while spawn meadow is dry ground', () => {
  const pondDepth = groundHeightAt(POND_CENTER.x, POND_CENTER.z);
  const spawnHeight = groundHeightAt(0, 14);
  assert.ok(pondDepth < WATER_LEVEL - 0.5, `Expected pond bed below water, got ${pondDepth}`);
  assert.ok(spawnHeight > WATER_LEVEL + 0.3, `Expected spawn above water, got ${spawnHeight}`);
});

test('wooden pier provides dry elevated footing above the pond edge', () => {
  const pierY = getPierFloorHeight(0.5, -4.5);
  assert.notEqual(pierY, null);
  assert.ok((pierY as number) > WATER_LEVEL + 0.3);
  assert.equal(walkableHeightAt(0.5, -4.5), Math.max(pierY as number, groundHeightAt(0.5, -4.5)));
});

test('perimeter hills rise beyond playable world radius', () => {
  const inner = groundHeightAt(20, 0);
  const outer = groundHeightAt(WORLD_RADIUS + 20, 0);
  assert.ok(outer > inner + 5, `Expected outer perimeter (${outer}) higher than inner (${inner})`);
});

test('virtual joystick applies deadzone and unit-circle clamping', () => {
  const dead = normalizeJoystickInput(3, 4, 50, 0.15);
  assert.deepEqual(dead, { x: 0, y: 0 });

  const clamped = normalizeJoystickInput(120, 0, 50, 0.12);
  assert.ok(Math.abs(clamped.x - 1) < 1e-6);
  assert.ok(Math.abs(clamped.y) < 1e-6);

  const diag = normalizeJoystickInput(100, 100, 50, 0.12);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.y) - 1) < 1e-6);
});

test('camera pitch clamps safely within vertical look bounds', () => {
  assert.ok(clampPitch(5) < Math.PI / 2);
  assert.ok(clampPitch(-5) > -Math.PI / 2);
  assert.equal(clampPitch(0.25), 0.25);
});

test('collision resolution pushes player out of tree trunks and keeps inside perimeter', () => {
  const colliders = [{ x: 10, z: 10, radius: 1.0 }];
  const resolved = resolvePlayerPosition(10.3, 10, colliders, 0.55);
  const dist = Math.hypot(resolved.x - 10, resolved.z - 10);
  assert.ok(dist >= 1.54, `Expected player pushed outside collider, dist=${dist}`);

  const bounded = resolvePlayerPosition(200, 0, [], 0.55);
  assert.ok(Math.hypot(bounded.x, bounded.z) <= WORLD_RADIUS);
});

test('landmark discovery triggers once per landmark within radius', () => {
  const first = LANDMARKS[0];
  const discovered = new Set<string>();
  const hit1 = findNewlyDiscoveredLandmarks(first.x + 1, first.z, discovered);
  assert.equal(hit1.length, 1);
  assert.equal(hit1[0].id, first.id);

  discovered.add(first.id);
  const hit2 = findNewlyDiscoveredLandmarks(first.x, first.z, discovered);
  assert.equal(hit2.length, 0);
});

test('cardinal direction labels match yaw headings', () => {
  assert.equal(getCardinalDirection(0), 'N');
  assert.equal(getCardinalDirection(-Math.PI / 2), 'L');
  assert.equal(getCardinalDirection(Math.PI), 'S');
  assert.equal(getCardinalDirection(Math.PI / 2), 'O');
});

test('seeded random generator is deterministic', () => {
  const r1 = createSeededRandom(42);
  const r2 = createSeededRandom(42);
  for (let i = 0; i < 10; i++) {
    assert.equal(r1(), r2());
  }
});
