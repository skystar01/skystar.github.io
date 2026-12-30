// Bit-exact port of flappy_bird_gymnasium (FlappyBird-v0, use_lidar=False, normalize_obs=True)
// 用于浏览器端本地运行训练好的 139 KB flappy-dqn.onnx，并与网页原版物理做 Sim-to-Real 对照。

export const GYM_CONSTANTS = {
  SCREEN_W: 288,
  SCREEN_H: 512,
  GROUND_Y: 512 * 0.79, // 404.48 (exact float from FlappyBirdEnv)
  PIPE_W: 52,
  PIPE_H: 320,
  PIPE_GAP: 100,
  PIPE_VEL_X: -4,
  PLAYER_W: 34,
  PLAYER_H: 24,
  PLAYER_X: Math.trunc(288 * 0.2), // 57
  INITIAL_PLAYER_Y: Math.trunc((512 - 24) / 2), // 244
  PLAYER_ACC_Y: 1,
  PLAYER_FLAP_ACC: -9,
  PLAYER_MAX_VEL_Y: 10,
  PLAYER_VEL_ROT: 3,
  PLAYER_ROT_THR: 20,
  GAP_YS: [20, 30, 40, 50, 60, 70, 80, 90],
  FPS: 30,
  STEP_MS: 1000 / 30,
};

export class FlappyGymEnv {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.reset();
  }

  _randomGapY() {
    const raw = Math.floor(this.rng() * GYM_CONSTANTS.GAP_YS.length);
    const idx = Math.max(0, Math.min(GYM_CONSTANTS.GAP_YS.length - 1, raw));
    return GYM_CONSTANTS.GAP_YS[idx] + Math.trunc(GYM_CONSTANTS.GROUND_Y * 0.2);
  }

  _spawnPipeX() {
    return GYM_CONSTANTS.SCREEN_W + GYM_CONSTANTS.PIPE_W + GYM_CONSTANTS.SCREEN_W * 0.2;
  }

  reset() {
    const { SCREEN_W, PLAYER_X, INITIAL_PLAYER_Y, PLAYER_FLAP_ACC } = GYM_CONSTANTS;
    this.playerX = PLAYER_X;
    this.playerY = INITIAL_PLAYER_Y;
    this.velY = PLAYER_FLAP_ACC;
    this.rot = 45;
    this.flapped = false;
    this.score = 0;
    this.done = false;
    this.steps = 0;
    this.pipes = [
      { x: SCREEN_W, gapY: this._randomGapY() },
      { x: SCREEN_W + SCREEN_W / 2, gapY: this._randomGapY() },
      { x: SCREEN_W + SCREEN_W, gapY: this._randomGapY() },
    ];
    return this.getObservation();
  }

  getObservation() {
    const { SCREEN_W, SCREEN_H, PIPE_GAP, PLAYER_MAX_VEL_Y } = GYM_CONSTANTS;
    const mapped = this.pipes.map((p) => {
      if (p.x > SCREEN_W) {
        return [1.0, 0.0, 1.0];
      }
      return [p.x / SCREEN_W, p.gapY / SCREEN_H, (p.gapY + PIPE_GAP) / SCREEN_H];
    });
    mapped.sort((a, b) => a[0] - b[0]);
    return [
      ...mapped[0],
      ...mapped[1],
      ...mapped[2],
      this.playerY / SCREEN_H,
      this.velY / PLAYER_MAX_VEL_Y,
      this.rot / 90,
    ];
  }

  getUpcomingPipe() {
    const ahead = this.pipes
      .filter((p) => p.x + GYM_CONSTANTS.PIPE_W > this.playerX)
      .sort((a, b) => a.x - b.x);
    if (ahead.length) return ahead[0];
    return [...this.pipes].sort((a, b) => a.x - b.x)[0];
  }

  _rectsCollide(ax, ay, aw, ah, bx, by, bw, bh) {
    const l1 = Math.trunc(ax);
    const t1 = Math.trunc(ay);
    const w1 = Math.trunc(aw);
    const h1 = Math.trunc(ah);
    const l2 = Math.trunc(bx);
    const t2 = Math.trunc(by);
    const w2 = Math.trunc(bw);
    const h2 = Math.trunc(bh);
    return l1 < l2 + w2 && l1 + w1 > l2 && t1 < t2 + h2 && t1 + h1 > t2;
  }

  _checkCrash() {
    const { GROUND_Y, PLAYER_H, PLAYER_W, PIPE_W, PIPE_H, PIPE_GAP } = GYM_CONSTANTS;
    if (this.playerY + PLAYER_H >= GROUND_Y - 1) return true;
    for (const p of this.pipes) {
      const hitUpper = this._rectsCollide(
        this.playerX,
        this.playerY,
        PLAYER_W,
        PLAYER_H,
        p.x,
        p.gapY - PIPE_H,
        PIPE_W,
        PIPE_H,
      );
      const hitLower = this._rectsCollide(
        this.playerX,
        this.playerY,
        PLAYER_W,
        PLAYER_H,
        p.x,
        p.gapY + PIPE_GAP,
        PIPE_W,
        PIPE_H,
      );
      if (hitUpper || hitLower) return true;
    }
    return false;
  }

  step(action) {
    if (this.done) {
      return { obs: this.getObservation(), score: this.score, done: true };
    }
    const {
      PLAYER_H,
      PLAYER_W,
      PLAYER_FLAP_ACC,
      PIPE_W,
      PLAYER_VEL_ROT,
      PLAYER_MAX_VEL_Y,
      PLAYER_ACC_Y,
      GROUND_Y,
      PIPE_VEL_X,
    } = GYM_CONSTANTS;

    if (action === 1 && this.playerY > -2 * PLAYER_H) {
      this.velY = PLAYER_FLAP_ACC;
      this.flapped = true;
    }

    const playerMid = this.playerX + PLAYER_W / 2;
    for (const p of this.pipes) {
      const pipeMid = p.x + PIPE_W / 2;
      if (pipeMid <= playerMid && playerMid < pipeMid + 4) {
        this.score += 1;
      }
    }

    if (this.rot > -90) {
      this.rot -= PLAYER_VEL_ROT;
    }

    if (this.velY < PLAYER_MAX_VEL_Y && !this.flapped) {
      this.velY += PLAYER_ACC_Y;
    }
    if (this.flapped) {
      this.flapped = false;
      this.rot = 45;
    }

    this.playerY += Math.min(this.velY, GROUND_Y - this.playerY - PLAYER_H);

    for (const p of this.pipes) {
      p.x += PIPE_VEL_X;
      if (p.x < -PIPE_W) {
        p.x = this._spawnPipeX();
        p.gapY = this._randomGapY();
      }
    }

    this.steps += 1;
    if (this._checkCrash()) {
      this.done = true;
      this.velY = 0;
    }

    return { obs: this.getObservation(), score: this.score, done: this.done };
  }
}

export default FlappyGymEnv;
