import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toBuilding, toRobot } from '../src/index.js';

const near = (actual, expected, label) => {
  assert.ok(
    Math.abs(actual[0] - expected[0]) < 1e-9 && Math.abs(actual[1] - expected[1]) < 1e-9,
    `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
};

test('toBuilding and toRobot map a known coordinate both ways', () => {
  // A quarter turn counterclockwise, doubled, then moved by (10, 5): the robot's
  // +x axis points along building +y.
  const t = { x: 10, y: 5, yaw_rad: Math.PI / 2, scale: 2 };
  near(toBuilding([1, 0], t), [10, 7], 'forward');
  near(toRobot([10, 7], t), [1, 0], 'inverse');
  near(toBuilding([0, 1], t), [8, 5], 'forward, robot +y');
});

test('toRobot undoes toBuilding with rotation, translation and non-unit scale', () => {
  const transforms = [
    { x: 10, y: 5, yaw_rad: Math.PI / 2, scale: 2 },
    { x: -3.5, y: 12.25, yaw_rad: -2.1, scale: 0.05 },
    { x: 100, y: -40, yaw_rad: 5.9, scale: 3.7 },
  ];
  for (const t of transforms) {
    for (const p of [[3.2, -1.7], [0, 0], [-25, 40.5]]) {
      near(toRobot(toBuilding(p, t), t), p, `${JSON.stringify(t)} ${JSON.stringify(p)}`);
    }
  }
});

test('toRobot stays finite for a tiny scale', () => {
  // Dividing cos and sin by the scale first made 1 / 1e-310 infinite, and
  // Infinity * 0 turned the transform's own origin into NaN.
  for (const yaw_rad of [0, Math.PI / 3]) {
    const t = { x: 4, y: -2, yaw_rad, scale: 1e-310 };
    const r = toRobot([4, -2], t);
    assert.ok(r.every(Number.isFinite), `yaw ${yaw_rad}: ${JSON.stringify(r)}`);
    near(r, [0, 0], `yaw ${yaw_rad}`);
  }
  // At the schema's limits the round trip still holds.
  for (const scale of [1.000001e-6, 1e6]) {
    const t = { x: 0, y: 0, yaw_rad: 0.7, scale };
    near(toRobot(toBuilding([3.2, -1.7], t), t), [3.2, -1.7], `scale ${scale}`);
  }
});
