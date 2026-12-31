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
        this.farCityOffset = 0;
        this.nearCityOffset = 0;
        this.clouds = [];
        this.stars = [];
        this.farCity = [];
        this.nearCity = [];
        this.moonCanvas = null;
        this.trail = [];
        this.particles = [];
        this.wingPhase = 0;
        this.visualTick = 0;

        this.colors = {
            skyTop: '#060913',
            skyMid: '#0c1428',
            skyLow: '#132241',
            skyHorizon: '#1c3259',
            groundTop: '#131826',
            groundBottom: '#090b10',
            birdBody: '#f59e0b',
            birdBeak: '#fb923c',
            pipeHighlight: '#5eead4',
            pipeGreen: '#2dd4bf',
            pipeDark: '#0f766e',
            pipeBorder: 'rgba(6, 18, 28, 0.65)',
            cloud: 'rgba(148, 163, 184, 0.09)',
        };

        this.initClouds();
        this.initVisualAssets();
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
                x: i * 118 + 20,
                y: 66 + (i % 3) * 44,
                w: 84 + (i % 2) * 34,
                h: 14 + (i % 3) * 4,
                speed: 0.22 + (i % 3) * 0.09,
            });
        }
    }

    initVisualAssets() {
        // 确定性伪随机生成器，保证星空与城市天际线构图稳定
        let seed = 20260419;
        const rand = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };

        this.stars = [];
        for (let i = 0; i < 36; i++) {
            this.stars.push({
                x: rand() * this.width,
                y: 16 + rand() * (this.height * 0.62 - 20),
                r: 0.7 + rand() * 1.4,
                alpha: 0.32 + rand() * 0.56,
                phase: rand() * Math.PI * 2,
                tint: rand() > 0.75 ? '#7dd3fc' : rand() > 0.9 ? '#fde68a' : '#e2e8f0',
            });
        }

        const buildCityStrip = (minH, maxH, minW, maxW, density, windowColors) => {
            const buildings = [];
            let x = 0;
            while (x < 400) {
                const remain = 400 - x;
                const w = remain < minW + 10 ? remain : Math.min(remain, Math.round(minW + rand() * (maxW - minW)));
                const h = Math.round(minH + rand() * (maxH - minH));
                const windows = [];
                const cols = Math.max(0, Math.floor((w - 10) / 8));
                const rows = Math.max(0, Math.floor((h - 14) / 11));
                for (let row = 0; row < rows; row++) {
                    for (let col = 0; col < cols; col++) {
                        if (rand() < density) {
                            windows.push({
                                ox: 6 + col * 8,
                                oy: 10 + row * 11,
                                color: windowColors[rand() > 0.35 ? 0 : 1],
                            });
                        }
                    }
                }
                buildings.push({
                    x,
                    w,
                    h,
                    antenna: rand() > 0.72 && w >= 26 ? Math.round(10 + rand() * 16) : 0,
                    windows,
                });
                x += w;
            }
            return buildings;
        };

        this.farCity = buildCityStrip(52, 138, 22, 42, 0.14, [
            'rgba(56, 189, 248, 0.24)',
            'rgba(251, 191, 36, 0.2)',
        ]);
        this.nearCity = buildCityStrip(34, 96, 26, 50, 0.2, [
            'rgba(56, 189, 248, 0.36)',
            'rgba(251, 191, 36, 0.28)',
        ]);

        // 预渲染透明底新月，避免对主画布使用 destination-out 擦除天空
        const off = document.createElement('canvas');
        off.width = 72;
        off.height = 72;
        const octx = off.getContext('2d');
        octx.fillStyle = '#e2e8f0';
        octx.beginPath();
        octx.arc(36, 36, 18, 0, Math.PI * 2);
        octx.fill();
        octx.globalCompositeOperation = 'destination-out';
        octx.beginPath();
        octx.arc(43, 30, 15, 0, Math.PI * 2);
        octx.fill();
        this.moonCanvas = off;
    }

    getBirdCenter() {
        if (this.physicsMode === 'gym') {
            const sx = this.width / GYM_CONSTANTS.SCREEN_W;
            const sy = this.height / GYM_CONSTANTS.SCREEN_H;
            return {
                x: (this.gymEnv.playerX + GYM_CONSTANTS.PLAYER_W / 2) * sx,
                y: (this.gymEnv.playerY + GYM_CONSTANTS.PLAYER_H / 2) * sy,
            };
        }
        return { x: this.bird.x, y: this.bird.y };
    }

    spawnFlapParticles(cx, cy) {
        this.wingPhase = Math.PI;
        const center = Number.isFinite(cx) && Number.isFinite(cy) ? { x: cx, y: cy } : this.getBirdCenter();
        const palette = this.aiMode
            ? ['#38bdf8', '#7dd3fc', '#2dd4bf']
            : ['#fbbf24', '#fde68a', '#fb923c'];
        const count = 4 + (Math.random() > 0.5 ? 1 : 0);
        for (let i = 0; i < count; i++) {
            this.particles.push({
                x: center.x - 8 + (Math.random() - 0.5) * 8,
                y: center.y + 6 + (Math.random() - 0.5) * 6,
                vx: -1.4 - Math.random() * 1.4,
                vy: 1.0 + Math.random() * 1.8,
                life: 16 + Math.random() * 10,
                maxLife: 26,
                r: 1.6 + Math.random() * 2.0,
                color: palette[i % palette.length],
            });
        }
        if (this.particles.length > 24) {
            this.particles.splice(0, this.particles.length - 24);
        }
    }

    updateVisualEffects(dtMs) {
        if (!this.gameRunning || this.gamePaused || this.gameOver) return;
        const stepScale = Math.min(3, Math.max(0, dtMs / 16.667));
        this.visualTick += stepScale;
        if (this.wingPhase > 0) {
            this.wingPhase = Math.max(0, this.wingPhase - 0.26 * stepScale);
        }

        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx * stepScale;
            p.y += p.vy * stepScale;
            p.vy += 0.08 * stepScale;
            p.life -= stepScale;
            if (p.life <= 0) {
                this.particles.splice(i, 1);
            }
        }

        const pos = this.getBirdCenter();
        const last = this.trail[this.trail.length - 1];
        if (!last || Math.hypot(pos.x - last.x, pos.y - last.y) >= 3) {
            this.trail.push({ x: pos.x, y: pos.y });
            if (this.trail.length > 12) {
                this.trail.shift();
            }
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
                this.spawnFlapParticles(this.bird.x, this.bird.y);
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
        this.trail = [];
        this.particles = [];
        this.wingPhase = 0;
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
        this.trail = [];
        this.particles = [];
        this.wingPhase = 0;
        this.lastPassedPipe = null;
        this.bird.y = this.height / 2;
        this.bird.velocity = 0;
        this.bird.rotation = 0;
        this.bgOffset = 0;
        this.groundOffset = 0;
        this.farCityOffset = 0;
        this.nearCityOffset = 0;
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
        this.farCityOffset = (this.farCityOffset + speed * 0.18) % 400;
        this.nearCityOffset = (this.nearCityOffset + speed * 0.42) % 400;
        this.groundOffset = (this.groundOffset + speed) % 336;
        this.clouds.forEach((cloud) => {
            cloud.x -= cloud.speed;
            if (cloud.x + cloud.w < -24) {
                cloud.x = this.width + 20 + Math.random() * 60;
                cloud.y = 54 + Math.random() * 140;
            }
        });
        for (let i = 0; i < this.trail.length; i++) {
            this.trail[i].x -= speed;
        }
        for (let i = 0; i < this.particles.length; i++) {
            this.particles[i].x -= speed * 0.35;
        }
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
            if (action === 1) {
                this.spawnFlapParticles();
            }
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
                this.spawnFlapParticles(this.bird.x, this.bird.y);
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

    drawBackdrop(groundY) {
        const ctx = this.ctx;

        // 4-stop nocturne sky gradient ending just above the ground rail
        const skyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
        skyGrad.addColorStop(0, this.colors.skyTop);
        skyGrad.addColorStop(0.38, this.colors.skyMid);
        skyGrad.addColorStop(0.76, this.colors.skyLow);
        skyGrad.addColorStop(1, this.colors.skyHorizon);
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, this.width, this.height);

        // Crescent moon + subtle ambient indigo/cyan halo
        const moonX = 325;
        const moonY = 88;
        const glow = ctx.createRadialGradient(moonX, moonY, 6, moonX, moonY, 78);
        glow.addColorStop(0, 'rgba(125, 211, 252, 0.22)');
        glow.addColorStop(0.45, 'rgba(99, 102, 241, 0.11)');
        glow.addColorStop(1, 'rgba(6, 9, 19, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(moonX - 80, moonY - 80, 160, 160);
        if (this.moonCanvas) {
            ctx.drawImage(this.moonCanvas, moonX - 36, moonY - 36);
        }

        // Breathing starfield (no shadowBlur inside loop)
        for (let i = 0; i < this.stars.length; i++) {
            const star = this.stars[i];
            const twinkle = 0.65 + 0.35 * Math.sin(this.visualTick * 0.04 + star.phase);
            ctx.globalAlpha = star.alpha * twinkle;
            ctx.fillStyle = star.tint;
            ctx.beginPath();
            ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;

        this.drawClouds();
        this.drawCityLayer(this.farCity, this.farCityOffset, groundY, '#0b1222');
        this.drawCityLayer(this.nearCity, this.nearCityOffset, groundY, '#0f1a31');
    }

    drawCityLayer(buildings, offset, baseY, color) {
        const ctx = this.ctx;
        for (let tile = 0; tile < 2; tile++) {
            const baseX = tile * 400 - offset;
            for (let i = 0; i < buildings.length; i++) {
                const b = buildings[i];
                const bx = baseX + b.x;
                if (bx + b.w < 0 || bx > this.width) continue;
                const by = baseY - b.h;
                ctx.fillStyle = color;
                ctx.fillRect(bx, by, b.w + 0.5, b.h);
                if (b.antenna > 0) {
                    ctx.fillRect(bx + Math.floor(b.w * 0.5) - 1, by - b.antenna, 2, b.antenna);
                }
                for (let j = 0; j < b.windows.length; j++) {
                    const win = b.windows[j];
                    ctx.fillStyle = win.color;
                    ctx.fillRect(bx + win.ox, by + win.oy, 3, 5);
                }
            }
        }
    }

    drawClouds() {
        const ctx = this.ctx;
        ctx.fillStyle = this.colors.cloud;
        for (let i = 0; i < this.clouds.length; i++) {
            const c = this.clouds[i];
            ctx.beginPath();
            ctx.roundRect(c.x, c.y, c.w, c.h, c.h / 2);
            ctx.fill();
            ctx.beginPath();
            ctx.roundRect(c.x + c.w * 0.18, c.y - c.h * 0.48, c.w * 0.52, c.h * 0.9, c.h * 0.45);
            ctx.fill();
        }
    }

    makePipeGradient(x, width) {
        const grad = this.ctx.createLinearGradient(x, 0, x + width, 0);
        grad.addColorStop(0, '#0a2e33');
        grad.addColorStop(0.18, '#0f766e');
        grad.addColorStop(0.36, '#2dd4bf');
        grad.addColorStop(0.5, '#5eead4');
        grad.addColorStop(0.78, '#0d5c5c');
        grad.addColorStop(1, '#072429');
        return grad;
    }

    drawPipeRect(x, topHeight, width, gap, groundY) {
        const ctx = this.ctx;
        const capH = 26;
        const capOverhang = 4;
        const capX = x - capOverhang;
        const capW = width + capOverhang * 2;
        const bottomY = topHeight + gap;
        const bottomH = Math.max(0, groundY - bottomY);
        const bodyGrad = this.makePipeGradient(x, width);
        const capGrad = this.makePipeGradient(capX, capW);

        ctx.save();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = this.colors.pipeBorder;

        if (topHeight > 0) {
            ctx.fillStyle = bodyGrad;
            ctx.fillRect(x, 0, width, topHeight);
            ctx.strokeRect(x, -1, width, topHeight + 1);

            const capY = topHeight - capH;
            if (capY > -capH) {
                // Cast shadow just above top flange
                ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
                ctx.fillRect(x, Math.max(0, capY - 5), width, Math.min(5, Math.max(0, capY)));

                ctx.fillStyle = capGrad;
                ctx.beginPath();
                ctx.roundRect(capX, capY, capW, capH, 4);
                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = 'rgba(204, 251, 241, 0.45)';
                ctx.fillRect(capX + 3, topHeight - 4, capW - 6, 2);
            }
        }

        if (bottomH > 0) {
            ctx.fillStyle = bodyGrad;
            ctx.fillRect(x, bottomY, width, bottomH);
            ctx.strokeRect(x, bottomY, width, bottomH + 1);

            const drawCapH = Math.min(capH, bottomH);
            if (bottomH > drawCapH) {
                // Cast shadow below lower flange
                ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
                ctx.fillRect(x, bottomY + drawCapH, width, Math.min(5, bottomH - drawCapH));
            }

            ctx.fillStyle = capGrad;
            ctx.beginPath();
            ctx.roundRect(capX, bottomY, capW, drawCapH, 4);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = 'rgba(204, 251, 241, 0.45)';
            ctx.fillRect(capX + 3, bottomY + 2, capW - 6, 2);
        }

        ctx.restore();
    }

    drawPipe(pipe) {
        this.drawPipeRect(pipe.x, pipe.topHeight, this.pipeWidth, this.pipeGap, this.height - this.groundHeight);
    }

    drawGround(groundY = this.height - this.groundHeight) {
        const ctx = this.ctx;
        const groundH = this.height - groundY;

        const baseGrad = ctx.createLinearGradient(0, groundY, 0, this.height);
        baseGrad.addColorStop(0, this.colors.groundTop);
        baseGrad.addColorStop(1, this.colors.groundBottom);
        ctx.fillStyle = baseGrad;
        ctx.fillRect(0, groundY, this.width, groundH);

        // Scrolling tech-deck diagonal chevron stripe strip (period 28px divides 336px evenly)
        const stripH = 14;
        const shift = this.groundOffset % 28;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, groundY + 2, this.width, stripH);
        ctx.clip();
        ctx.fillStyle = 'rgba(14, 23, 38, 0.9)';
        ctx.fillRect(0, groundY + 2, this.width, stripH);
        ctx.fillStyle = 'rgba(45, 212, 191, 0.2)';
        for (let x = -shift - 28; x < this.width + 28; x += 28) {
            ctx.beginPath();
            ctx.moveTo(x, groundY + 2 + stripH);
            ctx.lineTo(x + 12, groundY + 2 + stripH);
            ctx.lineTo(x + 22, groundY + 2);
            ctx.lineTo(x + 10, groundY + 2);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();

        // Subtle panel grid lines below strip
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, groundY + stripH + 2);
        ctx.lineTo(this.width, groundY + stripH + 2);
        for (let x = -(this.groundOffset % 56); x < this.width; x += 56) {
            ctx.moveTo(x, groundY + stripH + 2);
            ctx.lineTo(x, this.height);
        }
        ctx.stroke();

        // Soft cyan glow under rail + crisp 2px rail
        const glowGrad = ctx.createLinearGradient(0, groundY, 0, groundY + 10);
        glowGrad.addColorStop(0, 'rgba(45, 212, 191, 0.28)');
        glowGrad.addColorStop(1, 'rgba(45, 212, 191, 0)');
        ctx.fillStyle = glowGrad;
        ctx.fillRect(0, groundY, this.width, 10);

        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, groundY + 1);
        ctx.lineTo(this.width, groundY + 1);
        ctx.stroke();
    }

    drawTrail() {
        if (this.trail.length < 2) return;
        const ctx = this.ctx;
        const rgb = this.aiMode ? '56, 189, 248' : '251, 191, 36';
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = 1; i < this.trail.length; i++) {
            const p0 = this.trail[i - 1];
            const p1 = this.trail[i];
            const t = i / (this.trail.length - 1);
            ctx.strokeStyle = `rgba(${rgb}, ${(0.04 + t * 0.5).toFixed(3)})`;
            ctx.lineWidth = 1 + t * 3.6;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    drawParticles() {
        if (this.particles.length === 0) return;
        const ctx = this.ctx;
        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i];
            ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }

    drawBirdShape(cx, cy, radius, rotation) {
        const ctx = this.ctx;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rotation);

        // AI autopilot ambient halo
        if (this.aiMode) {
            const halo = ctx.createRadialGradient(0, 0, radius * 0.7, 0, 0, radius + 11);
            halo.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
            halo.addColorStop(1, 'rgba(56, 189, 248, 0)');
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(0, 0, radius + 11, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(0, 0, radius + 5.5, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Tail feather
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.moveTo(-radius * 0.7, -2);
        ctx.lineTo(-radius * 1.45, -7);
        ctx.lineTo(-radius * 1.22, 0.5);
        ctx.lineTo(-radius * 1.45, 7);
        ctx.lineTo(-radius * 0.68, 4.5);
        ctx.closePath();
        ctx.fill();

        // Radial-shaded body
        const bodyGrad = ctx.createRadialGradient(-radius * 0.3, -radius * 0.35, 2, 0, 0, radius * 1.1);
        bodyGrad.addColorStop(0, '#fef08a');
        bodyGrad.addColorStop(0.55, '#f59e0b');
        bodyGrad.addColorStop(1, '#b45309');
        ctx.fillStyle = bodyGrad;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(69, 26, 3, 0.55)';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // Warm belly crescent
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, radius - 0.8, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = 'rgba(254, 243, 199, 0.45)';
        ctx.beginPath();
        ctx.ellipse(2, radius * 0.68, radius * 0.82, radius * 0.46, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Dual-part coral-orange beak
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.moveTo(radius * 0.72, -3.5);
        ctx.quadraticCurveTo(radius * 1.55, -2.5, radius * 1.62, 1);
        ctx.lineTo(radius * 0.68, 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ea580c';
        ctx.beginPath();
        ctx.moveTo(radius * 0.68, 2);
        ctx.lineTo(radius * 1.48, 1.8);
        ctx.quadraticCurveTo(radius * 1.22, 6.2, radius * 0.62, 5.2);
        ctx.closePath();
        ctx.fill();

        // Animated bezier wing
        const wingLift = this.wingPhase > 0
            ? Math.sin(this.wingPhase) * 8.5
            : Math.sin(this.visualTick * 0.12) * 1.2;
        ctx.fillStyle = '#fde68a';
        ctx.strokeStyle = 'rgba(180, 83, 9, 0.65)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-2, 0.5);
        ctx.bezierCurveTo(-10, -4.5 - wingLift, -18, 2 - wingLift * 0.9, -11, 8 - wingLift * 0.35);
        ctx.quadraticCurveTo(-5, 9.5 - wingLift * 0.2, -1, 4.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Expressive eye
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(5.5, -4.8, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(7, -4.6, 2.35, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(7.8, -5.6, 0.95, 0, Math.PI * 2);
        ctx.fill();

        // Sleek cyan visor highlight in AI mode
        if (this.aiMode) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.36)';
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.85)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(0.2, -9.2, 11.4, 7.6, 3.2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = 'rgba(224, 242, 254, 0.6)';
            ctx.fillRect(2, -7.8, 5.5, 1.3);
        }

        ctx.restore();
    }

    drawBird() {
        this.drawBirdShape(this.bird.x, this.bird.y, this.bird.radius, this.bird.rotation);
    }

    drawGymGuide(sx, sy) {
        if (!this.aiMode) return;
        const upcoming = this.gymEnv.getUpcomingPipe();
        if (!upcoming) return;
        const ctx = this.ctx;
        const topY = upcoming.gapY * sy;
        const botY = (upcoming.gapY + GYM_CONSTANTS.PIPE_GAP) * sy;
        const centerY = (topY + botY) / 2;
        const pipeLeft = upcoming.x * sx;
        const pipeRight = (upcoming.x + GYM_CONSTANTS.PIPE_W) * sx;
        const birdCenter = this.getBirdCenter();

        ctx.save();
        // Dashed gap centerline
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, centerY);
        ctx.lineTo(Math.min(this.width, pipeRight > pipeLeft ? pipeRight : this.width), centerY);
        ctx.stroke();

        // Thin vertical dotted delta line from bird center to gap center
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(birdCenter.x, birdCenter.y);
        ctx.lineTo(birdCenter.x, centerY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(birdCenter.x, centerY, 2.4, 0, Math.PI * 2);
        ctx.fill();

        // Subtle [ / ] target brackets framing upcoming gap opening
        const arm = 7;
        const bxL = pipeLeft - 3;
        const bxR = pipeRight + 3;
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.78)';
        ctx.lineWidth = 1.8;
        if (bxL >= -8 && bxL <= this.width + 8) {
            ctx.beginPath();
            ctx.moveTo(bxL + arm, topY + 2);
            ctx.lineTo(bxL, topY + 2);
            ctx.lineTo(bxL, botY - 2);
            ctx.lineTo(bxL + arm, botY - 2);
            ctx.stroke();
        }
        if (bxR >= -8 && bxR <= this.width + 8) {
            ctx.beginPath();
            ctx.moveTo(bxR - arm, topY + 2);
            ctx.lineTo(bxR, topY + 2);
            ctx.lineTo(bxR, botY - 2);
            ctx.lineTo(bxR - arm, botY - 2);
            ctx.stroke();
        }
        ctx.restore();
    }

    drawModePill() {
        const ctx = this.ctx;
        const isGym = this.physicsMode === 'gym';
        const label = isGym ? 'GYM 30Hz' : 'WEB 原版';
        ctx.save();
        ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const padX = 8;
        const pillW = ctx.measureText(label).width + padX * 2;
        ctx.fillStyle = isGym ? 'rgba(56, 189, 248, 0.16)' : 'rgba(251, 146, 60, 0.18)';
        ctx.strokeStyle = isGym ? 'rgba(56, 189, 248, 0.48)' : 'rgba(251, 146, 60, 0.48)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(12, 12, pillW, 22, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isGym ? '#7dd3fc' : '#fdba74';
        ctx.fillText(label, 12 + padX, 23);

        if (this.aiMode) {
            const aiLabel = 'AI PILOT';
            const aiX = 12 + pillW + 6;
            const aiW = ctx.measureText(aiLabel).width + 24;
            ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
            ctx.beginPath();
            ctx.roundRect(aiX, 12, aiW, 22, 5);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#34d399';
            ctx.beginPath();
            ctx.arc(aiX + 9, 23, 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#6ee7b7';
            ctx.fillText(aiLabel, aiX + 16, 23);
        }
        ctx.restore();
    }

    drawScore() {
        const ctx = this.ctx;
        ctx.save();

        // Top-right BEST pill when a high score exists
        if (this.highScore > 0) {
            const bestLabel = `BEST ${this.highScore}`;
            ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            const padX = 9;
            const pillW = ctx.measureText(bestLabel).width + padX * 2;
            ctx.fillStyle = 'rgba(17, 18, 23, 0.62)';
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(this.width - 12 - pillW, 12, pillW, 22, 5);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(bestLabel, this.width - 12 - padX, 23);
        }

        // Clean top-center active score
        if (this.gameRunning && !this.gameOver) {
            ctx.font = '800 44px system-ui, -apple-system, "Segoe UI", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.shadowColor = 'rgba(6, 9, 19, 0.72)';
            ctx.shadowBlur = 12;
            ctx.shadowOffsetY = 3;
            ctx.fillStyle = '#f8fafc';
            ctx.fillText(this.score.toString(), this.width / 2, 46);
        }

        ctx.restore();
    }

    drawOverlayCard({ eyebrow, title, subtitle, badge, badgeColor, stats, hint, accentColors }) {
        const ctx = this.ctx;
        ctx.save();

        ctx.fillStyle = 'rgba(6, 9, 19, 0.56)';
        ctx.fillRect(0, 0, this.width, this.height);

        const cardW = 308;
        const hasBadge = Boolean(badge);
        const hasSubtitle = Boolean(subtitle);
        const hasStats = Array.isArray(stats) && stats.length > 0;
        const cardH = 128 + (hasBadge ? 34 : 0) + (hasSubtitle ? 26 : 0) + (hasStats ? 78 : 0);
        const cardX = (this.width - cardW) / 2;
        const cardY = Math.round((this.height - cardH) / 2 - 14);
        const radius = 14;

        // Card container with soft elevation shadow
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
        ctx.shadowBlur = 28;
        ctx.shadowOffsetY = 12;
        ctx.fillStyle = 'rgba(17, 18, 23, 0.92)';
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, radius);
        ctx.fill();
        ctx.restore();

        // Clipped 3px top accent bar
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, radius);
        ctx.clip();
        const topGrad = ctx.createLinearGradient(cardX, 0, cardX + cardW, 0);
        topGrad.addColorStop(0, accentColors?.[0] || '#6366f1');
        topGrad.addColorStop(1, accentColors?.[1] || '#38bdf8');
        ctx.fillStyle = topGrad;
        ctx.fillRect(cardX, cardY, cardW, 3);
        ctx.restore();

        // Hairline card border
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, radius);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let y = cardY + 32;

        // Eyebrow
        ctx.font = 'bold 10.5px ui-monospace, Consolas, monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(eyebrow, this.width / 2, y);
        y += 30;

        // Title
        ctx.font = '800 30px system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(title, this.width / 2, y);
        y += 28;

        // Optional status / record badge
        if (hasBadge) {
            ctx.font = 'bold 11px ui-monospace, Consolas, monospace';
            const bw = Math.min(cardW - 44, ctx.measureText(badge).width + 20);
            const bc = badgeColor && typeof badgeColor === 'object' ? badgeColor : {};
            ctx.fillStyle = bc.bg || 'rgba(56, 189, 248, 0.14)';
            ctx.strokeStyle = bc.border || 'rgba(56, 189, 248, 0.42)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect((this.width - bw) / 2, y - 6, bw, 22, 11);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = bc.text || '#7dd3fc';
            ctx.fillText(badge, this.width / 2, y + 5);
            y += 34;
        }

        // Optional subtitle
        if (hasSubtitle) {
            ctx.font = '500 13px system-ui, -apple-system, "Segoe UI", sans-serif';
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(subtitle, this.width / 2, y + 4);
            y += 28;
        }

        // Optional 2-column stat boxes
        if (hasStats) {
            const gap = 10;
            const innerW = cardW - 40;
            const boxW = (innerW - gap) / 2;
            const boxH = 60;
            const startX = cardX + 20;
            for (let i = 0; i < Math.min(2, stats.length); i++) {
                const bx = startX + i * (boxW + gap);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(bx, y - 4, boxW, boxH, 8);
                ctx.fill();
                ctx.stroke();

                ctx.font = 'bold 10px ui-monospace, Consolas, monospace';
                ctx.fillStyle = '#94a3b8';
                ctx.fillText(stats[i].label, bx + boxW / 2, y + 14);

                ctx.font = '800 24px ui-monospace, Consolas, monospace';
                ctx.fillStyle = stats[i].color || '#f8fafc';
                ctx.fillText(String(stats[i].value), bx + boxW / 2, y + 39);
            }
            y += 74;
        }

        // Hint footer
        if (hint) {
            ctx.font = '500 11.5px system-ui, -apple-system, "Segoe UI", sans-serif';
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(hint, this.width / 2, cardY + cardH - 20);
        }

        ctx.restore();
    }

    drawStartScreen() {
        const isGym = this.physicsMode === 'gym';
        let badge = '按 A 或点「召唤 AI」加载模型';
        let badgeColor = {
            bg: 'rgba(99, 102, 241, 0.16)',
            border: 'rgba(129, 140, 248, 0.4)',
            text: '#c7d2fe',
        };
        if (this.aiBackend === 'flask') {
            badge = 'AI READY · FLASK API';
            badgeColor = {
                bg: 'rgba(16, 185, 129, 0.16)',
                border: 'rgba(52, 211, 153, 0.45)',
                text: '#6ee7b7',
            };
        } else if (this.aiBackend === 'onnx' || this.aiModelLoaded) {
            badge = 'AI READY · ONNX WASM';
            badgeColor = {
                bg: 'rgba(16, 185, 129, 0.16)',
                border: 'rgba(52, 211, 153, 0.45)',
                text: '#6ee7b7',
            };
        }

        this.drawOverlayCard({
            eyebrow: isGym ? 'GYM 30HZ · INTERACTIVE LAB' : 'WEB LEGACY · SIM-TO-REAL',
            title: 'Flappy Bird',
            subtitle: '点击画布或按 Space 起飞',
            badge,
            badgeColor,
            hint: 'SPACE/↑/W 振翅  ·  P/ESC 暂停  ·  A 切换 AI',
            accentColors: isGym ? ['#6366f1', '#38bdf8'] : ['#f59e0b', '#fb923c'],
        });
    }

    drawGameOverScreen() {
        const isRecord = this.score >= this.highScore && this.score > 0;
        this.drawOverlayCard({
            eyebrow: 'RUN TERMINATED',
            title: 'Game Over',
            badge: isRecord ? 'NEW RECORD' : null,
            badgeColor: {
                bg: 'rgba(251, 191, 36, 0.16)',
                border: 'rgba(251, 191, 36, 0.48)',
                text: '#fde68a',
            },
            stats: [
                { label: 'SCORE', value: this.score, color: '#f8fafc' },
                { label: 'BEST', value: this.highScore, color: isRecord ? '#fbbf24' : '#7dd3fc' },
            ],
            hint: '点击画布或按 Space 重新开始',
            accentColors: isRecord ? ['#f59e0b', '#fbbf24'] : ['#6366f1', '#38bdf8'],
        });
    }

    drawPausedScreen() {
        this.drawOverlayCard({
            eyebrow: 'SIMULATION PAUSED',
            title: 'Paused',
            subtitle: '按 P 或 ESC 继续飞行',
            hint: 'A 切换 AI 模式  ·  侧栏按钮可重置',
            accentColors: ['#6366f1', '#38bdf8'],
        });
    }

    draw() {
        const isGym = this.physicsMode === 'gym';
        const sx = this.width / GYM_CONSTANTS.SCREEN_W;
        const sy = this.height / GYM_CONSTANTS.SCREEN_H;
        const groundY = isGym ? GYM_CONSTANTS.GROUND_Y * sy : this.height - this.groundHeight;

        this.drawBackdrop(groundY);

        if (isGym) {
            this.gymEnv.pipes.forEach((p) => {
                this.drawPipeRect(p.x * sx, p.gapY * sy, GYM_CONSTANTS.PIPE_W * sx, GYM_CONSTANTS.PIPE_GAP * sy, groundY);
            });
            this.drawGymGuide(sx, sy);
            this.drawGround(groundY);
            this.drawTrail();
            this.drawParticles();
            const cx = (this.gymEnv.playerX + GYM_CONSTANTS.PLAYER_W / 2) * sx;
            const cy = (this.gymEnv.playerY + GYM_CONSTANTS.PLAYER_H / 2) * sy;
            const visibleRotDeg = Math.min(GYM_CONSTANTS.PLAYER_ROT_THR, this.gymEnv.rot);
            this.drawBirdShape(cx, cy, 15, (-visibleRotDeg * Math.PI) / 180);
        } else {
            this.pipes.forEach((pipe) => this.drawPipe(pipe));
            this.drawGround(groundY);
            this.drawTrail();
            this.drawParticles();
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
        this.updateVisualEffects(dt);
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
