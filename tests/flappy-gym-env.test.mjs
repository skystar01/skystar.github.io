import assert from 'node:assert/strict';
import test from 'node:test';
import { FlappyGymEnv, GYM_CONSTANTS } from '../src/flappy-gym-env.js';

function fixedRng(values) {
  let i = 0;
  return () => {
    const v = values[i % values.length];
    i += 1;
    return v;
  };
}

test('FlappyGymEnv reset matches flappy_bird_gymnasium initial observation', () => {
  // index 5 -> GAP_YS[5] = 70 -> gapY = 70 + 80 = 150
  const env = new FlappyGymEnv(fixedRng([5 / 8, 7 / 8, 7 / 8]));
  const obs = env.reset();

  assert.equal(obs.length, 12);
  assert.equal(obs[0], 1.0);
  assert.equal(obs[1], 150 / GYM_CONSTANTS.SCREEN_H);
  assert.equal(obs[2], 250 / GYM_CONSTANTS.SCREEN_H);
  assert.deepEqual(obs.slice(3, 9), [1.0, 0.0, 1.0, 1.0, 0.0, 1.0]);
  assert.equal(obs[9], 244 / 512);
  assert.equal(obs[10], -0.9);
  assert.equal(obs[11], 0.5);
});

test('FlappyGymEnv step(0) and step(1) match exact kinematics', () => {
  const env = new FlappyGymEnv(fixedRng([0.5]));
  env.step(0);

  assert.equal(env.playerY, 236);
  assert.equal(env.velY, -8);
  assert.equal(env.rot, 42);
  assert.equal(env.pipes[0].x, 284);

  env.step(1);
  assert.equal(env.velY, -9);
  assert.equal(env.rot, 45);
});

test('FlappyGymEnv recycles passed pipe to spawn X with valid gapY', () => {
  const env = new FlappyGymEnv(fixedRng([0.0, 0.99]));
  env.pipes[0].x = -GYM_CONSTANTS.PIPE_W + 1; // -51 -> after step: -55 < -52
  env.step(0);

  const recycled = env.pipes[0];
  assert.equal(recycled.x, 397.6);
  assert.ok(recycled.gapY >= 100 && recycled.gapY <= 170);
});

test('FlappyGymEnv increments score when passing pipe midpoint', () => {
  const env = new FlappyGymEnv(fixedRng([0.5]));
  // playerMid = 57 + 17 = 74; pipeMid = x + 26 -> want pipeMid in (70, 74] -> x = 48 (pipeMid = 74)
  env.pipes[0] = { x: 48, gapY: 200 };
  env.playerY = 230;
  const res = env.step(0);

  assert.equal(res.score, 1);
  assert.equal(res.done, false);
});

test('FlappyGymEnv crashes on ground (velY=0) and tolerates ceiling y < 0', () => {
  const env = new FlappyGymEnv(fixedRng([0.5]));
  env.playerY = 2;
  env.pipes.forEach((p) => {
    p.x = 400;
  });
  const topRes = env.step(1);
  assert.ok(env.playerY < 0);
  assert.equal(topRes.done, false);

  env.playerY = GYM_CONSTANTS.GROUND_Y - GYM_CONSTANTS.PLAYER_H;
  env.velY = 5;
  const groundRes = env.step(0);
  assert.equal(groundRes.done, true);
  assert.equal(env.velY, 0);
});
