import { whenDomReady } from './dom-ready.js';
import { FlappyGymEnv, GYM_CONSTANTS } from './flappy-gym-env.js';
import { loadFlappyAi, predictWithDetails } from './flappy-onnx.js';

const PHYSICS_NOTES = {
    gym: 'Gymnasium 30Hz 对齐动力学（lift=-9, g=1）：与训练分布一致，按 A 观测 139 KB ONNX 策略正常穿管。',
    web: '网页原版物理（lift=-2.5, g=0.04）：衰减比训练慢 ~7×，用于现场复现 Sim-to-Real 失配与 Q(FLAP) 锁死。',
};

// ---------- flappy-bird.js ----------
class FlappyBird {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');

        this.width = 400;
        this.height = 600;
        this.groundHeight = 100;
        this.canvas.width = this.width;
        this.canvas.height = this.height;

        this.bird = {
            x: 100,
            y: this.height / 2,
            radius: 15,
            velocity: 0,
            gravity: 0.04,
            lift: -2.5,
            rotation: 0,
        };

        this.pipes = [];
        this.pipeWidth = 70;
        this.pipeGap = 150;
        this.pipeSpeed = 1.5;
        this.pipeFreq = 1500;

        this.physicsMode = 'gym'; // 'gym' (aligned to training) | 'web' (original browser physics)
        this.gymEnv = new FlappyGymEnv();
        this.pendingHumanFlap = false;
        this.lastFrameTime = 0;
        this.gymAccumMs = 0;
        this.loopToken = 0;
        this.onPhysicsChange = null;

        this.score = 0;
        this.highScore = (() => {
            SkyStorage.migrate('flappyHighScore', 'skystar:v1:flappy:best');
            return SkyStorage.getInt('skystar:v1:flappy:best', 0);
        })();
        this.gameRunning = false;
        this.gamePaused = false;
        this.gameOver = false;
        this.hasFlapped = false;
        this.loopRunning = false;

        this.aiMode = false;
        this.aiModelLoaded = false;
        this.aiBackend = null;        // 'flask' | 'onnx' —— 记录当前 AI 走哪条推理通道
        this.aiLoading = null;        // ONNX 加载中的 Promise,防重复触发
        this.emaMs = null;
        this.lastProbeTs = 0;
        this.onTelemetry = null;
        this.lastPassedPipe = null;
        this.backendUrl = 'http://127.0.0.1:5000';

        this.bgOffset = 0;
        this.groundOffset = 0;
        this.clouds = [];

        this.colors = {
            sky: '#1a2744',            // 深空暮色,贴合实验台舞台
            ground: '#3d2c1f',
            birdBody: '#fbbf24',
            birdBeak: '#ff6b35',
            pipeGreen: '#2dd4bf',
            pipeDark: '#0f766e',
            pipeBorder: '#115e59',
            cloud: 'rgba(148, 163, 184, 0.35)',
        };

        this.initClouds();
        this.bindEvents();
        this.checkBackend();
        this.draw();
    }

    async checkBackend() {
        // 仅在本地开发环境探测 Flask 后端。线上(GitHub Pages 等)127.0.0.1:5000
        // 必然不可达,若仍发起请求会在控制台留下毫无意义的 ERR_CONNECTION_REFUSED,
        // 因此非 localhost 直接跳过,留待按 A 时降级到浏览器端 ONNX。
        if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
            this.aiModelLoaded = false;
            return;
        }
        try {
            const response = await fetch(`${this.backendUrl}/`);
            if (response.ok) {
                this.aiBackend = 'flask';
                this.aiModelLoaded = true;
            }
        } catch (_error) {
            // 连不上 Flask 是常态(静态托管),留待按 A 时降级到 ONNX
            this.aiModelLoaded = false;
        }
    }

    // Flask 不在时的降级通道:加载浏览器端 ONNX 模型(仅首次有下载成本)
    async tryLoadOnnxAi() {
        if (this.aiLoading) return this.aiLoading;
        this.aiLoading = (async () => {
            try {
                if (typeof window.showToast === 'function') {
                    window.showToast('正在加载 ONNX 模型 (139 KB) 与 WASM 运行时（仅首次）…');
                }
                await loadFlappyAi();
                this.aiBackend = 'onnx';
                this.aiModelLoaded = true;
                if (typeof window.showToast === 'function') {
                    window.showToast('AI 就绪:浏览器本地推理,无需后端');
                }
            } catch (err) {
                console.error('ONNX 模型加载失败:', err);
                if (typeof window.showToast === 'function') {
                    window.showToast('AI 模型加载失败,请稍后再试');
                }
            }
        })();
        return this.aiLoading;
    }

    initClouds() {
        for (let i = 0; i < 4; i++) {
            this.clouds.push({
                x: Math.random() * this.width,
                y: 50 + Math.random() * 150,
                size: 0.5 + Math.random() * 0.5,
                speed: 0.3 + Math.random() * 0.5,
            });
        }
    }

    bindEvents() {
        this.canvas.addEventListener('click', () => this.flap());
        document.addEventListener('keydown', (e) => {
            // 仅当 Flappy Bird 容器处于 active 时才响应键盘
            if (!document.querySelector('.game-container.game-flappy.active')) return;
            if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
                e.preventDefault();
                this.flap();
            }
            if (e.code === 'KeyP' || e.code === 'Escape') {
                this.togglePause();
            }
            if (e.code === 'KeyA') {
                this.toggleAI();
            }
        });
    }

    setPhysicsMode(mode) {
        if (mode !== 'gym' && mode !== 'web') return;
        if (this.physicsMode === mode) return;
        const shouldResumeAI = this.aiMode && this.aiModelLoaded && (this.gameRunning || this.gameOver);
        this.physicsMode = mode;
        this.reset();
        this.onPhysicsChange?.(mode);
        if (shouldResumeAI) {
            this.start();
        }
    }

    emitTelemetry(payload, force = false) {
        if (typeof this.onTelemetry !== 'function') return;
        const now = performance.now();
        if (!force && now - this.lastProbeTs < 70) return;
        this.lastProbeTs = now;
        this.onTelemetry(payload);
    }

    async toggleAI() {
        if (!this.aiModelLoaded) {
            await this.tryLoadOnnxAi();          // Flask 不在时现场加载 ONNX
            if (!this.aiModelLoaded) return;
        }
        this.aiMode = !this.aiMode;
        if (this.aiMode && (!this.gameRunning || this.gameOver)) {
            this.start();
        } else if (!this.aiMode) {
            this.emitTelemetry({ state: 'manual' }, true);
            this.draw();
        }
    }

    flap() {
        if (this.gameOver) {
            this.reset();
            return;
        }
        if (!this.gameRunning) {
            this.start();
            return;
        }
        if (!this.aiMode) {
            if (this.physicsMode === 'gym') {
                this.pendingHumanFlap = true;
            } else {
                this.hasFlapped = true;
                this.bird.velocity = this.bird.lift;
            }
        }
    }

    start() {
        this.loopToken += 1;
        this.gameRunning = true;
        this.gameOver = false;
        this.gamePaused = false;
        this.hasFlapped = false;
        this.pendingHumanFlap = false;
        this.pipes = [];
        this.score = 0;
        this.lastPassedPipe = null;
        this.bird.y = this.height / 2;
        this.bird.velocity = 0;
        this.bird.rotation = 0;
        this.lastPipeTime = Date.now();
        this.lastFrameTime = performance.now();
        this.gymAccumMs = 0;
        if (this.physicsMode === 'gym') {
            this.gymEnv.reset();
        }
        this.loopRunning = true;
        this.gameLoop(this.loopToken);
    }

    reset() {
        this.loopToken += 1;
        this.gameRunning = false;
        this.gameOver = false;
        this.gamePaused = false;
        this.hasFlapped = false;
        this.pendingHumanFlap = false;
        this.loopRunning = false;
        this.score = 0;
        this.pipes = [];
        this.lastPassedPipe = null;
        this.bird.y = this.height / 2;
        this.bird.velocity = 0;
        this.bird.rotation = 0;
        this.bgOffset = 0;
        this.groundOffset = 0;
        this.gymAccumMs = 0;
        this.gymEnv.reset();
        this.emaMs = null;
        this.emitTelemetry({ state: 'idle' }, true);
        this.draw();
    }

    togglePause() {
        if (!this.gameRunning || this.gameOver) return;
        this.gamePaused = !this.gamePaused;
        if (!this.gamePaused) {
            this.lastFrameTime = performance.now();
            this.gymAccumMs = 0;
        }
        this.draw();
    }

    createPipe() {
        const topHeight = Math.random() * (this.height - this.groundHeight - this.pipeGap - 200) + 100;
        this.pipes.push({
            x: this.width,
            topHeight: topHeight,
            passed: false,
        });
    }

    getLastPassedPipe() {
        if (!this.lastPassedPipe) {
            return { x: 0, topY: 250, bottomY: 400 };
        }
        return {
            x: this.lastPassedPipe.x,
            topY: this.lastPassedPipe.topHeight,
            bottomY: this.lastPassedPipe.topHeight + this.pipeGap,
        };
    }

    getNextPipe() {
        if (this.pipes.length === 0) {
            return { x: this.width, topY: 250, bottomY: 400 };
        }
        const pipe = this.pipes[0];
        return {
            x: pipe.x,
            topY: pipe.topHeight,
            bottomY: pipe.topHeight + this.pipeGap,
        };
    }

    getNextNextPipe() {
        if (this.pipes.length < 2) {
            return { x: this.width + 200, topY: 250, bottomY: 400 };
        }
        const pipe = this.pipes[1];
        return {
            x: pipe.x,
            topY: pipe.topHeight,
            bottomY: pipe.topHeight + this.pipeGap,
        };
    }

    getGameState() {
        const lastPipe = this.getLastPassedPipe();
        const nextPipe = this.getNextPipe();
        const nextNextPipe = this.getNextNextPipe();

        return [
            lastPipe.x,
            lastPipe.topY,
            lastPipe.bottomY,
            nextPipe.x,
            nextPipe.topY,
            nextPipe.bottomY,
            nextNextPipe.x,
            nextNextPipe.topY,
            nextNextPipe.bottomY,
            this.bird.y,
            this.bird.velocity,
            this.bird.rotation,
        ];
    }

    async inferFromState(gymState, obsSlice) {
        if (!this.aiModelLoaded) return 0;

        // ONNX 通道:纯浏览器推理,零网络开销
        if (this.aiBackend === 'onnx') {
            try {
                const res = await predictWithDetails(gymState);
                this.emaMs = this.emaMs == null ? res.ms : this.emaMs * 0.8 + res.ms * 0.2;
                this.emitTelemetry({ ...res, emaMs: this.emaMs, obs: gymState, obsSlice });
                return res.action;
            } catch (error) {
                console.error('ONNX 推理失败:', error);
                return 0;
            }
        }

        // Flask 通道(本地开发): Flask 内部做 state/100,故乘回 100 再传
        try {
            const t0 = performance.now();
            const response = await fetch(`${this.backendUrl}/api/ai/action`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ state: gymState.map((v) => v * 100) }),
            });

            const data = await response.json();
            const ms = performance.now() - t0;
            this.emaMs = this.emaMs == null ? ms : this.emaMs * 0.8 + ms * 0.2;
            const qHold = Number.isFinite(data.q_values?.[0]) ? data.q_values[0] : null;
            const qFlap = Number.isFinite(data.q_values?.[1]) ? data.q_values[1] : null;
            this.emitTelemetry({
                action: data.action,
                qHold,
                qFlap,
                ms,
                emaMs: this.emaMs,
                backend: 'flask',
                obs: gymState,
                obsSlice,
            });
            return data.action;
        } catch (error) {
            console.error('AI inference error:', error);
            return 0;
        }
    }

    async getAIAction() {
        // ─── 原始网页物理 -> gymnasium 观测转换（保留用于 Sim-to-Real 失配对照）───
        const raw = this.getGameState();
        const W = this.width;
        const H = this.height;
        const VEL_SCALE = 0.9 / Math.abs(this.bird.lift);
        const rotNorm = (r) => (-r + Math.PI / 6) / (Math.PI / 2 + Math.PI / 6);
        const hasSecondPipe = this.pipes.length >= 2;
        const gymState = [
            raw[3] / W, raw[4] / H, raw[5] / H,
            hasSecondPipe ? raw[6] / W : 1.0,
            hasSecondPipe ? raw[7] / H : 0.0,
            hasSecondPipe ? raw[8] / H : 1.0,
            1.0, 0.0, 1.0,
            raw[9] / H,
            raw[10] * VEL_SCALE,
            rotNorm(raw[11]),
        ];
        return this.inferFromState(gymState);
    }

    scrollBackdrop(speed) {
        this.bgOffset = (this.bgOffset + 0.5) % 512;
        this.groundOffset = (this.groundOffset + speed) % 336;
        this.clouds.forEach((cloud) => {
            cloud.x -= cloud.speed;
            if (cloud.x < -100) {
                cloud.x = this.width + Math.random() * 100;
                cloud.y = 50 + Math.random() * 150;
            }
        });
    }

    async updateGym(dtMs, token) {
        this.gymAccumMs += dtMs;
        const stepMs = GYM_CONSTANTS.STEP_MS;
        let subSteps = 0;

        while (this.gymAccumMs >= stepMs && subSteps < 2) {
            this.gymAccumMs -= stepMs;
            subSteps += 1;

            let action = 0;
            if (this.aiMode && this.aiModelLoaded) {
                const obs = this.gymEnv.getObservation();
                const upcoming = this.gymEnv.getUpcomingPipe();
                const obsSlice = upcoming
                    ? [
                        upcoming.x / GYM_CONSTANTS.SCREEN_W,
                        upcoming.gapY / GYM_CONSTANTS.SCREEN_H,
                        this.gymEnv.playerY / GYM_CONSTANTS.SCREEN_H,
                        this.gymEnv.velY / GYM_CONSTANTS.PLAYER_MAX_VEL_Y,
                    ]
                    : null;
                action = await this.inferFromState(obs, obsSlice);
                if (token !== this.loopToken || !this.gameRunning || this.gamePaused || this.gameOver) {
                    return;
                }
            } else if (this.pendingHumanFlap) {
                action = 1;
                this.pendingHumanFlap = false;
            }

            const res = this.gymEnv.step(action);
            this.score = res.score;
            this.scrollBackdrop(Math.abs(GYM_CONSTANTS.PIPE_VEL_X) * (this.width / GYM_CONSTANTS.SCREEN_W));
            if (res.done) {
                this.gameOver = true;
                this.updateHighScore();
                break;
            }
        }
    }

    async updateWeb(token) {
        if (this.aiMode && this.aiModelLoaded) {
            const action = await this.getAIAction();
            if (token !== this.loopToken || !this.gameRunning || this.gamePaused || this.gameOver) {
                return;
            }
            if (action === 1) {
                this.hasFlapped = true;
                this.bird.velocity = this.bird.lift;
            }
        }

        if (this.hasFlapped) {
            this.bird.velocity += this.bird.gravity;
            this.bird.y += this.bird.velocity;
            this.bird.rotation = Math.min(Math.PI / 2, Math.max(-Math.PI / 6, this.bird.velocity * 0.15));
        }

        this.scrollBackdrop(this.pipeSpeed);

        this.pipes.forEach((pipe) => {
            pipe.x -= this.pipeSpeed;
            if (!pipe.passed && pipe.x + this.pipeWidth < this.bird.x) {
                pipe.passed = true;
                this.lastPassedPipe = pipe;
            }
        });

        if (this.pipes.length > 0 && this.pipes[0].x + this.pipeWidth < 0) {
            if (this.pipes[0].passed) {
                this.score++;
            }
            this.pipes.shift();
        }

        const now = Date.now();
        if (now - this.lastPipeTime > this.pipeFreq) {
            this.createPipe();
            this.lastPipeTime = now;
        }

        this.checkCollisions();
    }

    async update(dtMs, token) {
        if (!this.gameRunning || this.gamePaused || this.gameOver) return;
        if (this.physicsMode === 'gym') {
            await this.updateGym(dtMs, token);
        } else {
            await this.updateWeb(token);
        }
    }

    checkCollisions() {
        if (this.bird.y + this.bird.radius >= this.height - this.groundHeight ||
            this.bird.y - this.bird.radius <= 0) {
            this.gameOver = true;
            this.updateHighScore();
        }

        this.pipes.forEach((pipe) => {
            if (this.bird.x + this.bird.radius > pipe.x &&
                this.bird.x - this.bird.radius < pipe.x + this.pipeWidth) {
                if (this.bird.y - this.bird.radius < pipe.topHeight) {
                    this.gameOver = true;
                    this.updateHighScore();
                }
                if (this.bird.y + this.bird.radius > pipe.topHeight + this.pipeGap) {
                    this.gameOver = true;
                    this.updateHighScore();
                }
            }
        });
    }

    updateHighScore() {
        if (this.score > this.highScore) {
            this.highScore = this.score;
            SkyStorage.setInt('skystar:v1:flappy:best', this.highScore);
        }
    }

    drawClouds() {
        this.clouds.forEach((cloud) => {
            this.ctx.save();
            this.ctx.scale(cloud.size, cloud.size);
            this.ctx.fillStyle = this.colors.cloud;
            this.ctx.beginPath();
            this.ctx.arc(cloud.x / cloud.size, cloud.y / cloud.size, 20, 0, Math.PI * 2);
            this.ctx.arc(cloud.x / cloud.size + 25, cloud.y / cloud.size - 5, 25, 0, Math.PI * 2);
            this.ctx.arc(cloud.x / cloud.size + 50, cloud.y / cloud.size, 20, 0, Math.PI * 2);
            this.ctx.arc(cloud.x / cloud.size + 25, cloud.y / cloud.size + 5, 18, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.restore();
        });
    }

    drawPipeRect(x, topHeight, width, gap, groundY) {
        this.ctx.fillStyle = this.colors.pipeGreen;
        this.ctx.fillRect(x, 0, width, topHeight);

        this.ctx.fillStyle = this.colors.pipeDark;
        this.ctx.fillRect(x, topHeight - 30, width, 30);

        const bottomY = topHeight + gap;
        this.ctx.fillStyle = this.colors.pipeGreen;
        this.ctx.fillRect(x, bottomY, width, Math.max(0, groundY - bottomY));

        this.ctx.fillStyle = this.colors.pipeDark;
        this.ctx.fillRect(x, bottomY, width, 30);
    }

    drawPipe(pipe) {
        this.drawPipeRect(pipe.x, pipe.topHeight, this.pipeWidth, this.pipeGap, this.height - this.groundHeight);
    }

    drawGround(groundY = this.height - this.groundHeight) {
        this.ctx.fillStyle = this.colors.ground;
        this.ctx.fillRect(0, groundY, this.width, this.height - groundY);
        this.ctx.strokeStyle = '#646464';
        this.ctx.lineWidth = 3;
        this.ctx.beginPath();
        this.ctx.moveTo(0, groundY);
        this.ctx.lineTo(this.width, groundY);
        this.ctx.stroke();
    }

    drawBirdShape(cx, cy, radius, rotation) {
        this.ctx.save();
        this.ctx.translate(cx, cy);
        this.ctx.rotate(rotation);

        this.ctx.fillStyle = this.colors.birdBody;
        this.ctx.beginPath();
        this.ctx.arc(0, 0, radius, 0, Math.PI * 2);
        this.ctx.fill();

        this.ctx.fillStyle = '#000000';
        this.ctx.beginPath();
        this.ctx.arc(5, -5, 3, 0, Math.PI * 2);
        this.ctx.fill();

        this.ctx.fillStyle = '#ffffff';
        this.ctx.beginPath();
        this.ctx.arc(6, -4, 1.5, 0, Math.PI * 2);
        this.ctx.fill();

        this.ctx.restore();
    }

    drawBird() {
        this.drawBirdShape(this.bird.x, this.bird.y, this.bird.radius, this.bird.rotation);
    }

    drawGymGuide(sx, sy) {
        if (!this.aiMode) return;
        const upcoming = this.gymEnv.getUpcomingPipe();
        if (!upcoming) return;
        const centerY = (upcoming.gapY + GYM_CONSTANTS.PIPE_GAP / 2) * sy;
        const pipeLeft = Math.max(0, upcoming.x * sx);
        const pipeRight = Math.min(this.width, (upcoming.x + GYM_CONSTANTS.PIPE_W) * sx);
        this.ctx.save();
        this.ctx.setLineDash([5, 5]);
        this.ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        this.ctx.moveTo(0, centerY);
        this.ctx.lineTo(pipeRight > pipeLeft ? pipeRight : this.width, centerY);
        this.ctx.stroke();
        this.ctx.restore();
    }

    drawModePill() {
        const isGym = this.physicsMode === 'gym';
        const label = isGym ? 'GYM 30Hz' : 'WEB 原版';
        this.ctx.save();
        this.ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        this.ctx.textAlign = 'left';
        this.ctx.textBaseline = 'middle';
        const padX = 8;
        const pillW = this.ctx.measureText(label).width + padX * 2;
        this.ctx.fillStyle = isGym ? 'rgba(56, 189, 248, 0.16)' : 'rgba(251, 146, 60, 0.18)';
        this.ctx.strokeStyle = isGym ? 'rgba(56, 189, 248, 0.5)' : 'rgba(251, 146, 60, 0.5)';
        this.ctx.lineWidth = 1;
        this.ctx.beginPath();
        this.ctx.roundRect(12, 12, pillW, 22, 4);
        this.ctx.fill();
        this.ctx.stroke();
        this.ctx.fillStyle = isGym ? '#7dd3fc' : '#fdba74';
        this.ctx.fillText(label, 12 + padX, 23);
        this.ctx.restore();
    }

    drawScore() {
        this.ctx.fillStyle = '#ffffff';
        this.ctx.strokeStyle = '#000000';
        this.ctx.lineWidth = 3;
        this.ctx.font = 'bold 40px Arial';
        this.ctx.textAlign = 'center';

        this.ctx.strokeText(this.score.toString(), this.width / 2, 60);
        this.ctx.fillText(this.score.toString(), this.width / 2, 60);

        if (this.highScore > 0) {
            this.ctx.font = 'bold 16px Arial';
            this.ctx.strokeText(`High Score: ${this.highScore}`, this.width / 2, 90);
            this.ctx.fillText(`High Score: ${this.highScore}`, this.width / 2, 90);
        }

        if (this.aiMode) {
            this.ctx.fillStyle = '#44ff44';
            this.ctx.font = 'bold 18px Arial';
            this.ctx.strokeText('🤖 AI MODE', this.width / 2, 120);
            this.ctx.fillText('🤖 AI MODE', this.width / 2, 120);
        }
    }

    drawStartScreen() {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        this.ctx.fillRect(0, 0, this.width, this.height);

        this.ctx.fillStyle = '#ffffff';
        this.ctx.strokeStyle = '#000000';
        this.ctx.lineWidth = 4;

        this.ctx.font = 'bold 48px Arial';
        this.ctx.textAlign = 'center';

        this.ctx.strokeText('Flappy Bird', this.width / 2, this.height / 2 - 60);
        this.ctx.fillText('Flappy Bird', this.width / 2, this.height / 2 - 60);

        this.ctx.font = 'bold 24px Arial';
        this.ctx.strokeText('Click or Press SPACE to Start', this.width / 2, this.height / 2 + 20);
        this.ctx.fillText('Click or Press SPACE to Start', this.width / 2, this.height / 2 + 20);

        this.ctx.font = '18px Arial';
        this.ctx.strokeText('SPACE/↑/W - Fly | P/ESC - Pause | A - AI Mode', this.width / 2, this.height / 2 + 70);
        this.ctx.fillText('SPACE/↑/W - Fly | P/ESC - Pause | A - AI Mode', this.width / 2, this.height / 2 + 70);

        if (this.aiBackend === 'flask') {
            this.ctx.fillStyle = '#44ff44';
            this.ctx.strokeText('AI 就绪 · Flask 推理', this.width / 2, this.height / 2 + 110);
            this.ctx.fillText('AI 就绪 · Flask 推理', this.width / 2, this.height / 2 + 110);
        } else if (this.aiBackend === 'onnx' || this.aiModelLoaded) {
            this.ctx.fillStyle = '#44ff44';
            this.ctx.strokeText('AI 就绪 · 浏览器本地推理', this.width / 2, this.height / 2 + 110);
            this.ctx.fillText('AI 就绪 · 浏览器本地推理', this.width / 2, this.height / 2 + 110);
        } else {
            this.ctx.fillStyle = '#a5b4fc';
            this.ctx.strokeText('按 A / 点「召唤 AI」加载模型', this.width / 2, this.height / 2 + 110);
            this.ctx.fillText('按 A / 点「召唤 AI」加载模型', this.width / 2, this.height / 2 + 110);
        }
    }

    drawGameOverScreen() {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        this.ctx.fillRect(0, 0, this.width, this.height);

        this.ctx.fillStyle = '#ff4444';
        this.ctx.strokeStyle = '#000000';
        this.ctx.lineWidth = 4;
        this.ctx.font = 'bold 56px Arial';
        this.ctx.textAlign = 'center';

        this.ctx.strokeText('Game Over', this.width / 2, this.height / 2 - 60);
        this.ctx.fillText('Game Over', this.width / 2, this.height / 2 - 60);

        this.ctx.fillStyle = '#ffffff';
        this.ctx.font = 'bold 32px Arial';
        this.ctx.strokeText(`Score: ${this.score}`, this.width / 2, this.height / 2 + 10);
        this.ctx.fillText(`Score: ${this.score}`, this.width / 2, this.height / 2 + 10);

        if (this.score >= this.highScore && this.score > 0) {
            this.ctx.fillStyle = '#ffd700';
            this.ctx.strokeText('🎉 New Record! 🎉', this.width / 2, this.height / 2 + 55);
            this.ctx.fillText('🎉 New Record! 🎉', this.width / 2, this.height / 2 + 55);
        } else {
            this.ctx.fillStyle = '#aaaaaa';
            this.ctx.font = '24px Arial';
            this.ctx.strokeText(`High Score: ${this.highScore}`, this.width / 2, this.height / 2 + 55);
            this.ctx.fillText(`High Score: ${this.highScore}`, this.width / 2, this.height / 2 + 55);
        }

        this.ctx.fillStyle = '#44ff44';
        this.ctx.font = 'bold 24px Arial';
        this.ctx.strokeText('Click to Restart', this.width / 2, this.height / 2 + 100);
        this.ctx.fillText('Click to Restart', this.width / 2, this.height / 2 + 100);
    }

    drawPausedScreen() {
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        this.ctx.fillRect(0, 0, this.width, this.height);

        this.ctx.fillStyle = '#ffffff';
        this.ctx.strokeStyle = '#000000';
        this.ctx.lineWidth = 4;
        this.ctx.font = 'bold 48px Arial';
        this.ctx.textAlign = 'center';

        this.ctx.strokeText('Paused', this.width / 2, this.height / 2);
        this.ctx.fillText('Paused', this.width / 2, this.height / 2);

        this.ctx.font = '24px Arial';
        this.ctx.strokeText('Press P or ESC to Continue', this.width / 2, this.height / 2 + 50);
        this.ctx.fillText('Press P or ESC to Continue', this.width / 2, this.height / 2 + 50);
    }

    draw() {
        // 深空暮色渐变底,比单色更贴舞台
        const skyGrad = this.ctx.createLinearGradient(0, 0, 0, this.height);
        skyGrad.addColorStop(0, '#0b1228');
        skyGrad.addColorStop(0.55, this.colors.sky);
        skyGrad.addColorStop(1, '#243055');
        this.ctx.fillStyle = skyGrad;
        this.ctx.fillRect(0, 0, this.width, this.height);

        this.drawClouds();

        if (this.physicsMode === 'gym') {
            const sx = this.width / GYM_CONSTANTS.SCREEN_W;
            const sy = this.height / GYM_CONSTANTS.SCREEN_H;
            const groundY = GYM_CONSTANTS.GROUND_Y * sy;
            this.gymEnv.pipes.forEach((p) => {
                this.drawPipeRect(p.x * sx, p.gapY * sy, GYM_CONSTANTS.PIPE_W * sx, GYM_CONSTANTS.PIPE_GAP * sy, groundY);
            });
            this.drawGymGuide(sx, sy);
            this.drawGround(groundY);
            const cx = (this.gymEnv.playerX + GYM_CONSTANTS.PLAYER_W / 2) * sx;
            const cy = (this.gymEnv.playerY + GYM_CONSTANTS.PLAYER_H / 2) * sy;
            const visibleRotDeg = Math.min(GYM_CONSTANTS.PLAYER_ROT_THR, this.gymEnv.rot);
            this.drawBirdShape(cx, cy, 15, (-visibleRotDeg * Math.PI) / 180);
        } else {
            this.pipes.forEach((pipe) => this.drawPipe(pipe));
            this.drawGround();
            this.drawBird();
        }

        this.drawModePill();
        this.drawScore();

        if (!this.gameRunning && !this.gameOver) {
            this.drawStartScreen();
        }

        if (this.gameOver) {
            this.drawGameOverScreen();
        }

        if (this.gamePaused && this.gameRunning) {
            this.drawPausedScreen();
        }
    }

    async gameLoop(token) {
        if (token !== this.loopToken) return;
        const now = performance.now();
        const dt = Math.min(100, Math.max(0, now - this.lastFrameTime));
        this.lastFrameTime = now;

        await this.update(dt, token);
        if (token !== this.loopToken) return;
        this.draw();

        if (this.gameRunning && !this.gameOver) {
            requestAnimationFrame(() => this.gameLoop(token));
        } else {
            this.loopRunning = false;
        }
    }
}

whenDomReady(() => {
    const flappyGame = new FlappyBird('flappyCanvas');
    window.flappyGame = flappyGame;

    const aiButton = document.getElementById('flappyAIButton');
    const restartButton = document.getElementById('flappyRestartButton');
    const aiStatus = document.getElementById('flappyAIStatus');
    const highScoreEl = document.getElementById('flappyHighScore');
    const physicsButtons = document.querySelectorAll('.flappy-physics-btn[data-physics]');
    const probeNoteEl = document.getElementById('flappyProbeNote');
    const probeEls = {
        runtime: document.getElementById('flappyProbeRuntime'),
        ms: document.getElementById('flappyProbeMs'),
        action: document.getElementById('flappyProbeAction'),
        qHoldRow: document.getElementById('flappyQHoldRow'),
        qHoldVal: document.getElementById('flappyQHoldVal'),
        qHoldBar: document.getElementById('flappyQHoldBar'),
        qFlapRow: document.getElementById('flappyQFlapRow'),
        qFlapVal: document.getElementById('flappyQFlapVal'),
        qFlapBar: document.getElementById('flappyQFlapBar'),
        qMargin: document.getElementById('flappyQMargin'),
        obsDx: document.getElementById('flappyObsDx'),
        obsGap: document.getElementById('flappyObsGap'),
        obsY: document.getElementById('flappyObsY'),
        obsVel: document.getElementById('flappyObsVel'),
    };

    function syncPhysicsUI(mode) {
        physicsButtons.forEach((btn) => {
            const active = btn.dataset.physics === mode;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        });
        if (probeNoteEl) {
            probeNoteEl.textContent = PHYSICS_NOTES[mode] || PHYSICS_NOTES.gym;
        }
    }

    flappyGame.onPhysicsChange = (mode) => {
        syncPhysicsUI(mode);
        updateFlappyUI();
    };

    physicsButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const mode = btn.dataset.physics;
            if (mode) flappyGame.setPhysicsMode(mode);
        });
    });

    function runtimeLabel(backend) {
        if (!flappyGame.aiModelLoaded && !backend) return '待唤醒';
        return (backend || flappyGame.aiBackend) === 'flask' ? 'Flask API' : 'ONNX WASM · 139 KB';
    }

    function renderProbe(data) {
        if (!probeEls.runtime) return;
        if (!data || data.state === 'idle' || data.state === 'manual') {
            probeEls.runtime.textContent = runtimeLabel();
            if (probeEls.ms) probeEls.ms.textContent = '-- ms';
            if (probeEls.action) {
                probeEls.action.textContent = flappyGame.aiMode ? 'READY' : 'MANUAL';
                probeEls.action.classList.remove('is-flap');
            }
            probeEls.qHoldRow?.classList.remove('is-chosen');
            probeEls.qFlapRow?.classList.remove('is-chosen');
            if (probeEls.qHoldVal) probeEls.qHoldVal.textContent = '--';
            if (probeEls.qFlapVal) probeEls.qFlapVal.textContent = '--';
            if (probeEls.qHoldBar) probeEls.qHoldBar.style.width = '50%';
            if (probeEls.qFlapBar) probeEls.qFlapBar.style.width = '50%';
            if (probeEls.qMargin) probeEls.qMargin.textContent = '--';
            if (probeEls.obsDx) probeEls.obsDx.textContent = '--';
            if (probeEls.obsGap) probeEls.obsGap.textContent = '--';
            if (probeEls.obsY) probeEls.obsY.textContent = '--';
            if (probeEls.obsVel) probeEls.obsVel.textContent = '--';
            return;
        }

        probeEls.runtime.textContent = runtimeLabel(data.backend);
        if (probeEls.ms && Number.isFinite(data.ms)) {
            const avg = Number.isFinite(data.emaMs) ? data.emaMs : data.ms;
            probeEls.ms.textContent = `${data.ms.toFixed(data.ms < 10 ? 2 : 1)} ms (avg ${avg.toFixed(avg < 10 ? 2 : 1)})`;
        }
        if (probeEls.action) {
            const isFlap = data.action === 1;
            probeEls.action.textContent = isFlap ? 'FLAP' : 'HOLD';
            probeEls.action.classList.toggle('is-flap', isFlap);
        }

        if (Number.isFinite(data.qHold) && Number.isFinite(data.qFlap)) {
            if (probeEls.qHoldVal) probeEls.qHoldVal.textContent = data.qHold.toFixed(3);
            if (probeEls.qFlapVal) probeEls.qFlapVal.textContent = data.qFlap.toFixed(3);
            const diff = Math.max(-4, Math.min(4, data.qFlap - data.qHold));
            const pFlap = 1 / (1 + Math.exp(-diff * 2.5));
            const pHold = 1 - pFlap;
            if (probeEls.qHoldBar) probeEls.qHoldBar.style.width = `${Math.round(pHold * 100)}%`;
            if (probeEls.qFlapBar) probeEls.qFlapBar.style.width = `${Math.round(pFlap * 100)}%`;
            probeEls.qHoldRow?.classList.toggle('is-chosen', data.action === 0);
            probeEls.qFlapRow?.classList.toggle('is-chosen', data.action === 1);
            if (probeEls.qMargin) probeEls.qMargin.textContent = Math.abs(data.qFlap - data.qHold).toFixed(3);
        } else {
            probeEls.qHoldRow?.classList.remove('is-chosen');
            probeEls.qFlapRow?.classList.remove('is-chosen');
            if (probeEls.qHoldVal) probeEls.qHoldVal.textContent = '--';
            if (probeEls.qFlapVal) probeEls.qFlapVal.textContent = '--';
            if (probeEls.qHoldBar) probeEls.qHoldBar.style.width = '50%';
            if (probeEls.qFlapBar) probeEls.qFlapBar.style.width = '50%';
            if (probeEls.qMargin) probeEls.qMargin.textContent = '--';
        }

        const slice = Array.isArray(data.obsSlice) && data.obsSlice.length === 4
            ? data.obsSlice
            : (Array.isArray(data.obs) && data.obs.length >= 11 ? [data.obs[0], data.obs[1], data.obs[9], data.obs[10]] : null);
        if (slice) {
            if (probeEls.obsDx) probeEls.obsDx.textContent = slice[0].toFixed(2);
            if (probeEls.obsGap) probeEls.obsGap.textContent = slice[1].toFixed(2);
            if (probeEls.obsY) probeEls.obsY.textContent = slice[2].toFixed(2);
            if (probeEls.obsVel) probeEls.obsVel.textContent = slice[3].toFixed(2);
        }
    }

    flappyGame.onTelemetry = renderProbe;

    function updateFlappyUI() {
        if (highScoreEl) highScoreEl.textContent = flappyGame.highScore || 0;
        if (probeEls.runtime && !(flappyGame.aiMode && flappyGame.gameRunning)) {
            probeEls.runtime.textContent = runtimeLabel();
        }
        if (aiStatus) {
            if (!flappyGame.aiModelLoaded) {
                aiStatus.innerHTML = '<svg class="ico -robot" viewBox="0 0 24 24"><use href="#i-robot"/></svg> AI 待召唤';
                aiStatus.className = 'game-status status-player';
            } else if (flappyGame.aiMode) {
                aiStatus.innerHTML = '<svg class="ico -robot" viewBox="0 0 24 24"><use href="#i-robot"/></svg> AI 模式';
                aiStatus.className = 'game-status status-ai';
            } else {
                aiStatus.innerHTML = '<svg class="ico -hand-paper" viewBox="0 0 24 24"><use href="#i-hand"/></svg> 手动';
                aiStatus.className = 'game-status status-player';
            }
        }
        if (aiButton) {
            if (!flappyGame.aiModelLoaded) {
                aiButton.innerHTML = '<svg class="ico -robot" viewBox="0 0 24 24"><use href="#i-robot"/></svg> 召唤 AI 试玩';
                aiButton.disabled = false;
            } else if (flappyGame.aiMode) {
                aiButton.innerHTML = '<svg class="ico -user" viewBox="0 0 24 24"><use href="#i-user"/></svg> 切回手动';
                aiButton.disabled = false;
            } else {
                aiButton.innerHTML = '<svg class="ico -robot" viewBox="0 0 24 24"><use href="#i-robot"/></svg> 召唤 AI 试玩';
                aiButton.disabled = false;
            }
        }
    }

    if (aiButton) {
        aiButton.addEventListener('click', async () => {
            await flappyGame.toggleAI();
            updateFlappyUI();
        });
    }

    if (restartButton) {
        restartButton.addEventListener('click', () => {
            flappyGame.reset();
            updateFlappyUI();
        });
    }

    window.registerGame?.('flappy', {
        pause: () => {
            if (flappyGame.gameRunning && !flappyGame.gameOver) {
                flappyGame.gamePaused = true;
                flappyGame.draw();
            }
        },
        resume: () => {
            flappyGame.lastFrameTime = performance.now();
            flappyGame.gymAccumMs = 0;
            flappyGame.draw();
        },
    });

    syncPhysicsUI(flappyGame.physicsMode);
    renderProbe({ state: 'idle' });
    updateFlappyUI();
    setInterval(updateFlappyUI, 1500);
});
