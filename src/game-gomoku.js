import '../styles/game-gomoku.css';
import { whenDomReady } from './dom-ready.js';

// ---------- gomoku.js ----------
// ─── Gomoku (五子棋) ───
// 核心: minimax + alpha-beta 剪枝 + 棋型评估函数 + 候选点剪枝
// 棋型评分: 五连 100000 > 活四 10000 > 冲四 1000 > 活三 1000 > 眠三 100 > 活二 100 > ...

const SVG_NS = 'http://www.w3.org/2000/svg';

class GomokuGame {
    constructor() {
        this.BOARD_SIZE = 15;
        this.WIN_COUNT = 5;
        this.EMPTY = 0;
        this.BLACK = 1; // 玩家
        this.WHITE = 2; // AI (在 pve 模式下)

        this.board = [];
        this.currentPlayer = this.BLACK;
        this.moveHistory = []; // [{x, y, player}]
        this.lastMove = null;
        this.winner = null; // null | 1 | 2 | 'draw'
        this.winningCells = []; // 获胜 5 子的坐标
        this.gameActive = false;
        this.aiThinking = false;
        this.mode = 'pve'; // 'pve' | 'pvp'
        this.humanPlayer = this.BLACK;
        this.aiPlayer = this.WHITE;
        this.scores = SkyStorage.getJSON('skystar:v1:gomoku:scores', { black: 0, white: 0, draw: 0 });
        // 防御: 旧数据可能字段不全
        if (!this.scores || typeof this.scores !== 'object') this.scores = { black: 0, white: 0, draw: 0 };
        this.scores.black = this.scores.black || 0;
        this.scores.white = this.scores.white || 0;
        this.scores.draw = this.scores.draw || 0;

        this.cellEls = [];
        this.heatEls = [];
        this.heatmapEnabled = true;
        this.lastHeatmapData = null;
        this.lastRendered = Array.from({ length: this.BOARD_SIZE }, () => Array(this.BOARD_SIZE).fill(0));
        this.lastMarkedPiece = null;
        this.prevWinKeys = new Set();

        this.init();
    }

    // ─── 初始化 ───
    init() {
        this.buildBoard();
        this.bindControls();
        this.resetGame();
    }

    buildBoard() {
        const boardEl = document.getElementById('gomokuBoard');
        const linesEl = document.getElementById('gomokuBoardLines');
        const starsEl = document.getElementById('gomokuStarPoints');
        const heatEl = document.getElementById('gomokuHeatmap');
        const coordsTopEl = document.getElementById('gomokuCoordsTop');
        const coordsLeftEl = document.getElementById('gomokuCoordsLeft');
        if (!boardEl || !linesEl || !starsEl || !heatEl) return;

        const span = this.BOARD_SIZE - 1; // 14 等分，15 条线落在 0%..100%

        boardEl.innerHTML = '';
        linesEl.innerHTML = '';
        starsEl.innerHTML = '';
        heatEl.innerHTML = '';
        if (coordsTopEl) coordsTopEl.innerHTML = '';
        if (coordsLeftEl) coordsLeftEl.innerHTML = '';

        // 锐利 SVG 网格线 (15x15 交点, viewBox 0..140)
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'gomoku-grid-svg');
        svg.setAttribute('viewBox', '0 0 140 140');
        svg.setAttribute('preserveAspectRatio', 'none');
        for (let k = 0; k < this.BOARD_SIZE; k++) {
            const pos = String(k * 10);
            const hLine = document.createElementNS(SVG_NS, 'line');
            hLine.setAttribute('x1', '0');
            hLine.setAttribute('y1', pos);
            hLine.setAttribute('x2', '140');
            hLine.setAttribute('y2', pos);
            hLine.setAttribute('vector-effect', 'non-scaling-stroke');
            svg.appendChild(hLine);

            const vLine = document.createElementNS(SVG_NS, 'line');
            vLine.setAttribute('x1', pos);
            vLine.setAttribute('y1', '0');
            vLine.setAttribute('x2', pos);
            vLine.setAttribute('y2', '140');
            vLine.setAttribute('vector-effect', 'non-scaling-stroke');
            svg.appendChild(vLine);
        }
        const frame = document.createElementNS(SVG_NS, 'rect');
        frame.setAttribute('class', 'gomoku-grid-frame');
        frame.setAttribute('x', '0');
        frame.setAttribute('y', '0');
        frame.setAttribute('width', '140');
        frame.setAttribute('height', '140');
        frame.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(frame);
        linesEl.appendChild(svg);

        // 坐标刻度 A–O / 1–15
        if (coordsTopEl) {
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                const label = document.createElement('span');
                label.className = 'gomoku-coord';
                label.textContent = String.fromCharCode(65 + j);
                label.style.left = `${(j / span) * 100}%`;
                coordsTopEl.appendChild(label);
            }
        }
        if (coordsLeftEl) {
            for (let i = 0; i < this.BOARD_SIZE; i++) {
                const label = document.createElement('span');
                label.className = 'gomoku-coord';
                label.textContent = String(i + 1);
                label.style.top = `${(i / span) * 100}%`;
                coordsLeftEl.appendChild(label);
            }
        }

        // 225 个交点 cell 与热力图节点 (严格共享 14 等分坐标系)
        this.cellEls = Array.from({ length: this.BOARD_SIZE }, () => Array(this.BOARD_SIZE).fill(null));
        this.heatEls = Array.from({ length: this.BOARD_SIZE }, () => Array(this.BOARD_SIZE).fill(null));
        const cellFrag = document.createDocumentFragment();
        const heatFrag = document.createDocumentFragment();
        for (let i = 0; i < this.BOARD_SIZE; i++) {
            const topPct = `${(i / span) * 100}%`;
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                const leftPct = `${(j / span) * 100}%`;

                const cell = document.createElement('div');
                cell.className = 'gomoku-cell';
                cell.dataset.x = String(i);
                cell.dataset.y = String(j);
                cell.style.left = leftPct;
                cell.style.top = topPct;
                cell.addEventListener('click', () => this.onCellClick(i, j));
                this.cellEls[i][j] = cell;
                cellFrag.appendChild(cell);

                const heat = document.createElement('div');
                heat.className = 'gomoku-heat';
                heat.dataset.x = String(i);
                heat.dataset.y = String(j);
                heat.style.left = leftPct;
                heat.style.top = topPct;
                this.heatEls[i][j] = heat;
                heatFrag.appendChild(heat);
            }
        }
        boardEl.appendChild(cellFrag);
        heatEl.appendChild(heatFrag);

        // 5 个定位点 (天元 + 4 星)
        const stars = [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]];
        stars.forEach(([x, y]) => {
            const dot = document.createElement('div');
            dot.className = 'gomoku-star-point';
            dot.style.left = `${(y / span) * 100}%`;
            dot.style.top = `${(x / span) * 100}%`;
            starsEl.appendChild(dot);
        });
    }

    bindControls() {
        document.querySelectorAll('.gomoku-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => this.setMode(btn.dataset.mode));
        });
        const resetBtn = document.getElementById('gomokuReset');
        const undoBtn = document.getElementById('gomokuUndo');
        const heatBtn = document.getElementById('gomokuHeatToggle');
        if (resetBtn) resetBtn.addEventListener('click', () => this.resetGame());
        if (undoBtn) undoBtn.addEventListener('click', () => this.undo());
        if (heatBtn) {
            heatBtn.addEventListener('click', () => this.toggleHeatmap());
        }
    }

    toggleHeatmap() {
        if (this.mode !== 'pve') return;
        this.heatmapEnabled = !this.heatmapEnabled;
        this.syncHeatToggle();
        if (this.heatmapEnabled && this.lastHeatmapData) {
            this.showHeatmap(this.lastHeatmapData);
        } else {
            this.hideHeatmap();
        }
    }

    syncHeatToggle() {
        const heatBtn = document.getElementById('gomokuHeatToggle');
        if (!heatBtn) return;
        const disabled = this.mode !== 'pve';
        heatBtn.disabled = disabled;
        heatBtn.classList.toggle('active', !disabled && this.heatmapEnabled);
        heatBtn.setAttribute('aria-pressed', String(!disabled && this.heatmapEnabled));
    }

    syncUndoButton() {
        const undoBtn = document.getElementById('gomokuUndo');
        if (!undoBtn) return;
        undoBtn.disabled = this.moveHistory.length === 0 || this.aiThinking;
    }

    // ─── 模式与重置 ───
    setMode(mode) {
        if (mode === this.mode) return;
        this.mode = mode;
        document.querySelectorAll('.gomoku-mode-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.mode === mode);
        });
        this.syncHeatToggle();
        this.resetGame();
    }

    resetGame() {
        this.board = Array.from({ length: this.BOARD_SIZE }, () =>
            Array(this.BOARD_SIZE).fill(this.EMPTY)
        );
        this.currentPlayer = this.BLACK; // 黑先
        this.moveHistory = [];
        this.lastMove = null;
        this.winner = null;
        this.winningCells = [];
        this.gameActive = true;
        this.aiThinking = false;
        this.lastHeatmapData = null;
        this.hideHeatmap();
        this.renderBoard();
        this.updateStatus();
        this.updateScores();
        this.syncUndoButton();
        this.syncHeatToggle();
    }

    // ─── 落子 ───
    onCellClick(x, y) {
        if (!this.gameActive || this.aiThinking) return;
        if (this.board[x][y] !== this.EMPTY) return;
        // 人机模式下, 只允许玩家落子
        if (this.mode === 'pve' && this.currentPlayer !== this.humanPlayer) return;
        this.makeMove(x, y, false);
        // 触发 AI
        if (this.mode === 'pve' && this.gameActive) {
            this.aiMove();
        }
    }

    makeMove(x, y, preserveHeatmap = false) {
        const player = this.currentPlayer;
        this.board[x][y] = player;
        this.moveHistory.push({ x, y, player });
        this.lastMove = { x, y, player };

        // 胜负判定
        const winLine = this.checkWin(x, y, player);
        if (winLine) {
            this.winner = player;
            this.gameActive = false;
            this.winningCells = winLine;
            this.scores[player === this.BLACK ? 'black' : 'white']++;
        } else if (this.moveHistory.length === this.BOARD_SIZE * this.BOARD_SIZE) {
            this.winner = 'draw';
            this.gameActive = false;
            this.scores.draw++;
        } else {
            this.currentPlayer = player === this.BLACK ? this.WHITE : this.BLACK;
        }

        if (preserveHeatmap && this.heatmapEnabled && this.mode === 'pve' && this.lastHeatmapData) {
            this.showHeatmap(this.lastHeatmapData);
        } else {
            this.lastHeatmapData = null;
            this.hideHeatmap();
        }

        this.renderBoard();
        this.updateStatus();
        this.updateScores();
        this.syncUndoButton();
    }

    // ─── 胜负判定 ───
    // 从 (x, y) 向 4 个方向延伸, 找到连续的同色连子; 返回 5 子坐标数组
    checkWin(x, y, player) {
        const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
        for (const [dx, dy] of dirs) {
            const line = [{ x, y }];
            // 正向
            for (let k = 1; k < this.WIN_COUNT; k++) {
                const nx = x + dx * k;
                const ny = y + dy * k;
                if (nx < 0 || nx >= this.BOARD_SIZE || ny < 0 || ny >= this.BOARD_SIZE) break;
                if (this.board[nx][ny] !== player) break;
                line.push({ x: nx, y: ny });
            }
            // 反向
            for (let k = 1; k < this.WIN_COUNT; k++) {
                const nx = x - dx * k;
                const ny = y - dy * k;
                if (nx < 0 || nx >= this.BOARD_SIZE || ny < 0 || ny >= this.BOARD_SIZE) break;
                if (this.board[nx][ny] !== player) break;
                line.unshift({ x: nx, y: ny });
            }
            if (line.length >= this.WIN_COUNT) {
                return line.slice(0, this.WIN_COUNT);
            }
        }
        return null;
    }

    // ─── 悔棋 ───
    undo() {
        if (this.aiThinking) return;
        if (this.moveHistory.length === 0) return;
        const undoCount = this.mode === 'pve' ? 2 : 1;
        for (let i = 0; i < undoCount && this.moveHistory.length > 0; i++) {
            const last = this.moveHistory.pop();
            this.board[last.x][last.y] = this.EMPTY;
        }
        this.winner = null;
        this.winningCells = [];
        this.gameActive = true;
        this.lastMove = this.moveHistory.length > 0
            ? { ...this.moveHistory[this.moveHistory.length - 1] }
            : null;
        this.currentPlayer = this.moveHistory.length > 0
            ? (this.moveHistory[this.moveHistory.length - 1].player === this.BLACK ? this.WHITE : this.BLACK)
            : this.BLACK;
        this.lastHeatmapData = null;
        this.hideHeatmap();
        this.renderBoard();
        this.updateStatus();
        this.syncUndoButton();
    }

    // ─── AI ───
    aiMove() {
        this.aiThinking = true;
        this.updateStatus();
        this.syncUndoButton();
        this.renderBoard();
        // 异步, 避免阻塞 UI
        setTimeout(() => {
            const move = this.findBestMove();
            this.aiThinking = false;
            if (move && this.gameActive) {
                this.makeMove(move.x, move.y, true);
            } else {
                this.updateStatus();
                this.syncUndoButton();
                this.renderBoard();
            }
        }, 80);
    }

    // 搜索深度: 开局浅 (2), 中局深 (3-4), 残局深 (4)
    getSearchDepth() {
        // 0 / 未设置 = 跟随步数的自动策略; 手动指定则全程固定深度
        const forced = window.aiLab?.get('gomoku', 'searchDepth', 0);
        if (forced) return forced;
        const n = this.moveHistory.length;
        if (n < 6) return 3; // 开局: 浅一些
        if (n < 30) return 4; // 中局: 较深
        return 4; // 残局: 4 层
    }

    // 候选点剪枝: 已有棋子 2 格内 OR 必杀/必防点
    // 返回按"紧迫度"排序的前 K 个候选点
    getCandidateMoves(limit = 14) {
        if (this.moveHistory.length === 0) {
            return [{ x: 7, y: 7 }];
        }
        const candidates = [];
        for (let i = 0; i < this.BOARD_SIZE; i++) {
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                if (this.board[i][j] !== this.EMPTY) continue;
                // 检查 2 格内是否有子
                let near = false;
                for (let dx = -2; dx <= 2 && !near; dx++) {
                    for (let dy = -2; dy <= 2 && !near; dy++) {
                        if (dx === 0 && dy === 0) continue;
                        const nx = i + dx;
                        const ny = j + dy;
                        if (nx >= 0 && nx < this.BOARD_SIZE && ny >= 0 && ny < this.BOARD_SIZE &&
                            this.board[nx][ny] !== this.EMPTY) {
                            near = true;
                        }
                    }
                }
                if (near) candidates.push({ x: i, y: j });
            }
        }
        if (candidates.length <= limit) return candidates;

        // 评分排序: 双方紧迫度 = max(AI 落子收益, 玩家落子收益 * 1.15)
        // 防守略优先于进攻 (避免 AI 忽视对方的 4 连)
        const scored = candidates.map((move) => {
            this.board[move.x][move.y] = this.aiPlayer;
            const aiScore = this.evaluatePoint(move.x, move.y, this.aiPlayer);
            this.board[move.x][move.y] = this.humanPlayer;
            const humanScore = this.evaluatePoint(move.x, move.y, this.humanPlayer);
            this.board[move.x][move.y] = this.EMPTY;
            return { x: move.x, y: move.y, score: Math.max(aiScore, humanScore * 1.15) };
        });
        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, limit).map((s) => ({ x: s.x, y: s.y }));
    }

    // 找最佳落子
    findBestMove() {
        const candidates = this.getCandidateMoves(14);
        if (candidates.length === 0) return { x: 7, y: 7 };

        const depth = this.getSearchDepth();
        let bestScore = -Infinity;
        let bestMove = candidates[0];
        const movesWithScore = [];
        const startedAt = performance.now();

        for (const move of candidates) {
            this.board[move.x][move.y] = this.aiPlayer;
            const score = this.minimax(depth - 1, -Infinity, Infinity, false);
            this.board[move.x][move.y] = this.EMPTY;
            movesWithScore.push({ ...move, score });
            if (score > bestScore) {
                bestScore = score;
                bestMove = move;
            }
        }

        if (window.aiTrace) {
            const sorted = [...movesWithScore].sort((a, b) => b.score - a.score);
            const coord = `${String.fromCharCode(65 + bestMove.y)}${bestMove.x + 1}`;
            window.aiTrace.report('gomoku', {
                candidates: candidates.length,
                unit: '个候选点',
                ms: performance.now() - startedAt,
                choice: coord,
                score: sorted[0]?.score,
                runnerUp: sorted[1]?.score,
                meta: `深度 ${depth}`,
            });
        }

        // 先缓存评估结果，由 makeMove(move.x, move.y, true) 在落子后保留显示
        this.lastHeatmapData = { moves: movesWithScore, best: bestMove };
        return bestMove;
    }

    // minimax + alpha-beta
    // isMax=true 表示当前层是 AI 走 (取 max), false 表示玩家走 (取 min)
    minimax(depth, alpha, beta, isMax) {
        if (depth === 0) return this.evaluate();

        const candidates = this.getCandidateMoves(10);
        if (candidates.length === 0) return this.evaluate();

        let nextAlpha = alpha;
        let nextBeta = beta;
        if (isMax) {
            let maxScore = -Infinity;
            for (const move of candidates) {
                this.board[move.x][move.y] = this.aiPlayer;
                if (this.checkWin(move.x, move.y, this.aiPlayer)) {
                    this.board[move.x][move.y] = this.EMPTY;
                    return 1000000;
                }
                const score = this.minimax(depth - 1, nextAlpha, nextBeta, false);
                this.board[move.x][move.y] = this.EMPTY;
                if (score > maxScore) maxScore = score;
                if (maxScore > nextAlpha) nextAlpha = maxScore;
                if (nextBeta <= nextAlpha) break;
            }
            return maxScore;
        }
        let minScore = Infinity;
        for (const move of candidates) {
            this.board[move.x][move.y] = this.humanPlayer;
            if (this.checkWin(move.x, move.y, this.humanPlayer)) {
                this.board[move.x][move.y] = this.EMPTY;
                return -1000000;
            }
            const score = this.minimax(depth - 1, nextAlpha, nextBeta, true);
            this.board[move.x][move.y] = this.EMPTY;
            if (score < minScore) minScore = score;
            if (minScore < nextBeta) nextBeta = minScore;
            if (nextBeta <= nextAlpha) break;
        }
        return minScore;
    }

    // ─── 评估函数 ───
    evaluate() {
        let aiScore = 0;
        let humanScore = 0;
        for (let i = 0; i < this.BOARD_SIZE; i++) {
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                if (this.board[i][j] === this.aiPlayer) {
                    aiScore += this.evaluatePoint(i, j, this.aiPlayer);
                } else if (this.board[i][j] === this.humanPlayer) {
                    humanScore += this.evaluatePoint(i, j, this.humanPlayer);
                }
            }
        }
        return aiScore - humanScore;
    }

    evaluatePoint(x, y, player) {
        const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
        let total = 0;
        for (const [dx, dy] of dirs) {
            total += this.evaluateLine(x, y, dx, dy, player);
        }
        return total;
    }

    evaluateLine(x, y, dx, dy, player) {
        let count = 1;
        let leftOpen = 0;
        let rightOpen = 0;

        let i = 1;
        while (true) {
            const nx = x + dx * i;
            const ny = y + dy * i;
            if (nx < 0 || nx >= this.BOARD_SIZE || ny < 0 || ny >= this.BOARD_SIZE) { rightOpen = 0; break; }
            if (this.board[nx][ny] === player) { count++; i++; continue; }
            if (this.board[nx][ny] === this.EMPTY) { rightOpen = 1; break; }
            rightOpen = 0;
            break;
        }
        i = 1;
        while (true) {
            const nx = x - dx * i;
            const ny = y - dy * i;
            if (nx < 0 || nx >= this.BOARD_SIZE || ny < 0 || ny >= this.BOARD_SIZE) { leftOpen = 0; break; }
            if (this.board[nx][ny] === player) { count++; i++; continue; }
            if (this.board[nx][ny] === this.EMPTY) { leftOpen = 1; break; }
            leftOpen = 0;
            break;
        }

        if (count >= 5) return 100000;
        const openEnds = leftOpen + rightOpen;
        if (openEnds === 0) return 0;
        if (openEnds === 2) {
            if (count === 4) return 10000;
            if (count === 3) return 1000;
            if (count === 2) return 100;
            return 10;
        }
        if (count === 4) return 1000;
        if (count === 3) return 100;
        if (count === 2) return 10;
        return 1;
    }

    // ─── 热力图 ───
    clearHeatmapNodes() {
        for (let i = 0; i < this.BOARD_SIZE; i++) {
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                const heat = this.heatEls[i]?.[j];
                if (!heat) continue;
                heat.textContent = '';
                heat.className = 'gomoku-heat';
                heat.style.removeProperty('--heat-alpha');
                heat.style.removeProperty('background');
            }
        }
    }

    showHeatmap(data) {
        const heatEl = document.getElementById('gomokuHeatmap');
        if (!heatEl || !data?.moves?.length) return;

        this.clearHeatmapNodes();

        const visibleMoves = data.moves.filter((m) => this.board[m.x][m.y] === this.EMPTY);
        if (visibleMoves.length === 0) {
            heatEl.classList.remove('show');
            return;
        }

        const scores = visibleMoves.map((m) => m.score);
        const minScore = Math.min(...scores);
        const maxScore = Math.max(...scores);
        const spread = maxScore - minScore;

        const ranked = [...visibleMoves].sort((a, b) => b.score - a.score);
        const rankMap = new Map(ranked.map((m, idx) => [`${m.x},${m.y}`, idx]));

        for (const m of visibleMoves) {
            const heat = this.heatEls[m.x]?.[m.y];
            if (!heat) continue;
            const norm = spread > 0 ? (m.score - minScore) / spread : 0.65;
            const rank = rankMap.get(`${m.x},${m.y}`) ?? 99;
            const alpha = (0.24 + norm * 0.54).toFixed(2);
            heat.style.setProperty('--heat-alpha', alpha);
            if (norm >= 0.72) {
                heat.classList.add('is-hot');
            } else if (m.score >= 0) {
                heat.classList.add('is-mid');
            } else {
                heat.classList.add('is-cold');
            }
            if (rank < 5) {
                heat.classList.add('is-top');
                heat.textContent = `#${rank + 1}`;
            } else if (Math.abs(m.score) >= 1000) {
                heat.textContent = `${Math.round(m.score / 100) / 10}k`;
            }
        }

        heatEl.classList.add('show');
    }

    hideHeatmap() {
        const heatEl = document.getElementById('gomokuHeatmap');
        if (heatEl) heatEl.classList.remove('show');
        this.clearHeatmapNodes();
    }

    // ─── 渲染（增量更新，避免每步重建 225 格导致已有棋子重播动画）───
    renderBoard() {
        const boardEl = document.getElementById('gomokuBoard');
        if (!boardEl || this.cellEls.length === 0) return;

        const interactive = this.gameActive && !this.aiThinking &&
            (this.mode === 'pvp' || this.currentPlayer === this.humanPlayer);
        boardEl.dataset.turn = this.currentPlayer === this.BLACK ? 'black' : 'white';
        boardEl.classList.toggle('is-interactive', interactive);

        if (this.lastMarkedPiece) {
            this.lastMarkedPiece.classList.remove('last-move');
            this.lastMarkedPiece = null;
        }

        for (const key of this.prevWinKeys) {
            const [rx, ry] = key.split(',').map(Number);
            this.cellEls[rx]?.[ry]?.classList.remove('win-cell');
        }
        const winSet = new Set(this.winningCells.map((c) => `${c.x},${c.y}`));
        this.prevWinKeys = winSet;

        for (let i = 0; i < this.BOARD_SIZE; i++) {
            for (let j = 0; j < this.BOARD_SIZE; j++) {
                const cell = this.cellEls[i][j];
                const v = this.board[i][j];
                const prev = this.lastRendered[i][j];

                if (v !== prev) {
                    if (v === this.EMPTY) {
                        cell.textContent = '';
                    } else {
                        const piece = document.createElement('div');
                        piece.className = `gomoku-piece ${v === this.BLACK ? 'black' : 'white'} is-new`;
                        cell.textContent = '';
                        cell.appendChild(piece);
                    }
                    this.lastRendered[i][j] = v;
                }

                if (winSet.has(`${i},${j}`)) {
                    cell.classList.add('win-cell');
                }
            }
        }

        if (this.lastMove) {
            const lastCell = this.cellEls[this.lastMove.x]?.[this.lastMove.y];
            const piece = lastCell?.querySelector('.gomoku-piece');
            if (piece) {
                piece.classList.add('last-move');
                this.lastMarkedPiece = piece;
            }
        }

        const winSvg = document.getElementById('gomokuWinSvg');
        if (winSvg) {
            winSvg.textContent = '';
            if (this.winningCells.length >= 2) {
                const start = this.winningCells[0];
                const end = this.winningCells[this.winningCells.length - 1];
                const line = document.createElementNS(SVG_NS, 'line');
                line.setAttribute('class', 'gomoku-win-line');
                line.setAttribute('x1', String(start.y * 10));
                line.setAttribute('y1', String(start.x * 10));
                line.setAttribute('x2', String(end.y * 10));
                line.setAttribute('y2', String(end.x * 10));
                winSvg.appendChild(line);
            }
        }
    }

    updateStatus() {
        const statusEl = document.getElementById('gomokuStatus');
        if (!statusEl) return;
        statusEl.classList.remove('thinking');

        if (this.winner === 'draw') {
            statusEl.innerHTML = '<span class="status-draw"></span> 双方平局';
            return;
        }
        if (this.winner) {
            const name = this.winner === this.BLACK ? '黑方' : '白方';
            const iconClass = this.winner === this.BLACK ? 'black' : 'white';
            statusEl.innerHTML = `<span class="status-icon ${iconClass}"></span> ${name} 获胜`;
            return;
        }
        if (this.aiThinking) {
            statusEl.classList.add('thinking');
            statusEl.innerHTML = '<span class="status-pulse"></span> AI 搜索中';
            return;
        }
        const name = this.currentPlayer === this.BLACK ? '黑方' : '白方';
        const iconClass = this.currentPlayer === this.BLACK ? 'black' : 'white';
        statusEl.innerHTML = `<span class="status-icon ${iconClass}"></span> ${name} 回合`;
    }

    updateScores() {
        const blackEl = document.getElementById('gomokuScoreBlack');
        const whiteEl = document.getElementById('gomokuScoreWhite');
        const drawEl = document.getElementById('gomokuScoreDraw');
        if (blackEl) blackEl.textContent = this.scores.black;
        if (whiteEl) whiteEl.textContent = this.scores.white;
        if (drawEl) drawEl.textContent = this.scores.draw;
        SkyStorage.setJSON('skystar:v1:gomoku:scores', this.scores);
    }
}

// ─── 启动 ───
whenDomReady(() => {
    if (document.getElementById('gomokuBoard')) {
        window.gomokuGame = new GomokuGame();
        window.fitGomoku = (container) => {
            const board = container.querySelector('.gomoku-board-wrapper');
            if (!board) return;
            const cs = getComputedStyle(container);
            const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
            const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
            const cw = container.clientWidth - padX;
            const ch = container.clientHeight - padY;
            // 不再重复计入 .gomoku-mode-toggle（它已在 .gomoku-header 内）
            const others = container.querySelectorAll('.gomoku-header, .gomoku-status, .gomoku-controls, .gomoku-help');
            let otherH = 0;
            others.forEach((el) => {
                const s = getComputedStyle(el);
                otherH += el.offsetHeight;
                otherH += (parseFloat(s.marginTop) || 0) + (parseFloat(s.marginBottom) || 0);
            });
            const availH = ch - otherH - 12;
            const size = Math.max(250, Math.min(cw, availH, 540));
            board.style.width = `${Math.floor(size)}px`;
            board.style.maxWidth = `${Math.floor(size)}px`;
            board.style.maxHeight = `${Math.floor(size)}px`;
        };
    }
});
