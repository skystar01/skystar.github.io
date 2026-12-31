// src/game-reversi.js -- 黑白棋（Othello）
// 独立懒加载：只有切到本游戏才下载，不进公共游戏包。
//
// AI: negamax + α-β 剪枝，权重实时读 window.aiLab。

import '../styles/game-reversi.css';
import { searchReversiAsync } from './ai-worker-client.js';
import {
    applyMove,
    BLACK,
    cellName,
    countDiscs,
    DEFAULT_WEIGHTS,
    flipsAt,
    initialBoard,
    legalMoves,
    opp,
    searchBest,
    WHITE,
} from './reversi-engine.js';
import SkyStorage from './storage.js';

const STORE_KEY = 'skystar:v1:reversi:record';
const CORNERS = new Set([0, 7, 56, 63]);

function readWeights() {
    const lab = window.aiLab;
    if (!lab) return { ...DEFAULT_WEIGHTS, depth: 3 };
    return {
        corner: lab.get('reversi', 'wCorner', DEFAULT_WEIGHTS.corner),
        edge: lab.get('reversi', 'wEdge', DEFAULT_WEIGHTS.edge),
        mobility: lab.get('reversi', 'wMobility', DEFAULT_WEIGHTS.mobility),
        disc: lab.get('reversi', 'wDisc', DEFAULT_WEIGHTS.disc),
        depth: lab.get('reversi', 'depth', 3),
    };
}

// ─── 界面 ───

class ReversiGame {
    constructor() {
        this.boardEl = document.getElementById('reversiBoard');
        this.coordsTopEl = document.getElementById('reversiCoordsTop');
        this.coordsLeftEl = document.getElementById('reversiCoordsLeft');
        this.statusEl = document.getElementById('reversiStatus');
        this.blackEl = document.getElementById('reversiBlackScore');
        this.whiteEl = document.getElementById('reversiWhiteScore');
        this.blackBoxEl = document.querySelector('.reversi-score-box.is-black');
        this.whiteBoxEl = document.querySelector('.reversi-score-box.is-white');
        this.balanceBlackEl = document.getElementById('reversiBalanceBlack');
        this.recordEl = document.getElementById('reversiRecord');
        this.startBtn = document.getElementById('reversiStart');
        this.restartBtn = document.getElementById('reversiRestart');
        this.overlay = document.getElementById('reversiOverlay');
        this.overlayTitle = document.getElementById('reversiOverlayTitle');
        this.overlayMsg = document.getElementById('reversiOverlayMsg');
        this.overlayBtn = document.getElementById('reversiOverlayBtn');

        this.human = BLACK;
        this.ai = WHITE;
        this.aiTimer = null;
        this.animTimer = null;
        this.epoch = 0;
        this.previewedFlips = [];
        this.previewBadgeCell = null;

        this.buildCells();

        this.startBtn?.addEventListener('click', () => this.restart());
        this.restartBtn?.addEventListener('click', () => this.restart());
        this.overlayBtn?.addEventListener('click', () => this.restart());
        this.boardEl?.addEventListener('click', (e) => this.onCellClick(e));
        this.boardEl?.addEventListener('pointerover', (e) => this.onCellHover(e));
        this.boardEl?.addEventListener('pointerleave', () => this.clearHoverPreview());

        this.restart();
    }

    buildCells() {
        if (!this.boardEl) return;

        if (this.coordsTopEl) {
            this.coordsTopEl.innerHTML = '';
            for (let c = 1; c <= 8; c++) {
                const span = document.createElement('span');
                span.textContent = String(c);
                this.coordsTopEl.appendChild(span);
            }
        }
        if (this.coordsLeftEl) {
            this.coordsLeftEl.innerHTML = '';
            for (let r = 1; r <= 8; r++) {
                const span = document.createElement('span');
                span.textContent = String(r);
                this.coordsLeftEl.appendChild(span);
            }
        }

        this.boardEl.innerHTML = '';
        this.cells = [];
        for (let i = 0; i < 64; i++) {
            const cell = document.createElement('button');
            cell.type = 'button';
            cell.className = 'reversi-cell';
            if (CORNERS.has(i)) cell.classList.add('is-corner');
            cell.dataset.index = String(i);
            cell.setAttribute('aria-label', cellName(i));

            const disc = document.createElement('span');
            disc.className = 'reversi-disc';
            const badge = document.createElement('span');
            badge.className = 'reversi-flip-badge';
            badge.setAttribute('aria-hidden', 'true');
            cell.append(disc, badge);

            this.boardEl.appendChild(cell);
            this.cells.push(cell);
        }
    }

    restart() {
        this.epoch++;
        clearTimeout(this.aiTimer);
        clearTimeout(this.animTimer);
        this.aiTimer = null;
        this.animTimer = null;
        this.clearHoverPreview();
        this.board = initialBoard();
        this.turn = BLACK;
        this.playing = true;
        this.busy = false;
        this.lastMove = -1;
        this.overlay?.classList.remove('is-open');
        this.render();
        this.syncStatus();
        this.maybeAutoPass();
    }

    get aiTurn() {
        return this.playing && this.turn === this.ai;
    }

    clearHoverPreview() {
        if (this.previewedFlips.length) {
            for (const idx of this.previewedFlips) {
                this.cells?.[idx]?.classList.remove('is-preview-flip');
            }
            this.previewedFlips = [];
        }
        if (this.previewBadgeCell) {
            const badge = this.previewBadgeCell.querySelector('.reversi-flip-badge');
            if (badge) badge.textContent = '';
            this.previewBadgeCell = null;
        }
    }

    onCellHover(event) {
        const cell = event.target.closest('.reversi-cell');
        if (!cell?.classList.contains('is-legal') || !this.playing || this.busy || this.turn !== this.human) {
            this.clearHoverPreview();
            return;
        }
        if (cell === this.previewBadgeCell) return;
        this.clearHoverPreview();

        const pos = Number(cell.dataset.index);
        const flips = flipsAt(this.board, pos, this.human);
        if (!flips?.length) return;

        for (const idx of flips) {
            this.cells[idx]?.classList.add('is-preview-flip');
        }
        this.previewedFlips = flips;
        const badge = cell.querySelector('.reversi-flip-badge');
        if (badge) badge.textContent = `+${flips.length}`;
        this.previewBadgeCell = cell;
    }

    onCellClick(event) {
        const cell = event.target.closest('.reversi-cell');
        if (!cell || !this.playing || this.busy || this.turn !== this.human) return;
        const pos = Number(cell.dataset.index);
        if (!flipsAt(this.board, pos, this.human)) return;
        this.place(pos, this.human);
        if (!this.playing) return;
        this.scheduleAI();
    }

    place(pos, player) {
        const flips = flipsAt(this.board, pos, player) || [];
        this.board = applyMove(this.board, pos, player);
        this.lastMove = pos;
        this.turn = opp(player);
        this.render({ placed: pos, flips });
        this.syncStatus();
    }

    scheduleAI() {
        if (!this.aiTurn) return;
        this.busy = true;
        this.syncStatus();
        clearTimeout(this.aiTimer);
        this.aiTimer = setTimeout(() => this.aiStep(), 420);
    }

    async aiStep() {
        if (!this.playing || this.turn !== this.ai) { this.busy = false; return; }
        const stepEpoch = this.epoch;
        const W = readWeights();
        const res = await searchReversiAsync(this.board, this.ai, W);
        if (stepEpoch !== this.epoch || !this.playing || this.turn !== this.ai) {
            this.busy = false;
            return;
        }
        if (!res) { this.busy = false; this.maybeAutoPass(); return; }

        if (window.aiTrace) {
            window.aiTrace.report('reversi', {
                candidates: res.scored.length,
                unit: '个落点',
                ms: res.ms,
                choice: cellName(res.move),
                score: res.best,
                runnerUp: res.runnerUp,
                meta: `深度 ${res.depth}`,
            });
        }

        this.busy = false;
        this.place(res.move, this.ai);
        if (!this.playing) return;
        this.maybeAutoPass();
        if (this.aiTurn) this.scheduleAI();
    }

    /** 轮到的一方无子可落就轮空；双方都无子可落则收官结算 */
    maybeAutoPass() {
        if (!this.playing) return;
        if (legalMoves(this.board, this.turn).length) return;

        const otherHasMove = legalMoves(this.board, opp(this.turn)).length;
        if (!otherHasMove) { this.finish(); return; }

        this.turn = opp(this.turn);
        this.render();
        this.syncStatus();
        if (this.aiTurn) this.scheduleAI();
    }

    finish() {
        this.playing = false;
        this.busy = false;
        clearTimeout(this.aiTimer);
        const { black, white } = countDiscs(this.board);
        const humanScore = this.human === BLACK ? black : white;
        const aiScore = this.human === BLACK ? white : black;
        const outcome = humanScore > aiScore ? 'win' : humanScore < aiScore ? 'lose' : 'draw';
        this.updateRecord(outcome);
        this.render();

        const title = outcome === 'win' ? '你赢了' : outcome === 'lose' ? 'AI 获胜' : '平局';
        if (this.overlayTitle) this.overlayTitle.textContent = title;
        if (this.overlayMsg) this.overlayMsg.textContent = `你 ${humanScore} : ${aiScore} AI`;
        this.overlay?.classList.add('is-open');
        if (this.statusEl) {
            this.statusEl.classList.remove('is-thinking');
            this.statusEl.textContent = `${title} · 你 ${humanScore} : ${aiScore} AI`;
        }
    }

    updateRecord(outcome) {
        let record = { win: 0, lose: 0, draw: 0 };
        try {
            const saved = SkyStorage.getJSON(STORE_KEY, null);
            if (saved && typeof saved === 'object') record = { ...record, ...saved };
        } catch { /* 存储不可用时只影响记录显示 */ }
        record[outcome] = (record[outcome] || 0) + 1;
        SkyStorage.setJSON(STORE_KEY, record);
        this.renderRecord(record);
    }

    renderRecord(record) {
        if (!this.recordEl) return;
        const r = record || SkyStorage.getJSON(STORE_KEY, null) || { win: 0, lose: 0, draw: 0 };
        this.recordEl.textContent = `${r.win || 0} 胜 ${r.lose || 0} 负${r.draw ? ` ${r.draw} 平` : ''}`;
    }

    render(anim = null) {
        if (!this.cells) return;
        this.clearHoverPreview();
        clearTimeout(this.animTimer);

        const { black, white } = countDiscs(this.board);
        if (this.blackEl) this.blackEl.textContent = String(black);
        if (this.whiteEl) this.whiteEl.textContent = String(white);
        if (this.balanceBlackEl) {
            const total = Math.max(1, black + white);
            this.balanceBlackEl.style.width = `${((black / total) * 100).toFixed(1)}%`;
        }

        this.blackBoxEl?.classList.toggle('is-active-turn', this.playing && this.turn === BLACK);
        this.whiteBoxEl?.classList.toggle('is-active-turn', this.playing && this.turn === WHITE);

        const legal = this.playing && this.turn === this.human ? new Set(legalMoves(this.board, this.human)) : new Set();
        for (let i = 0; i < 64; i++) {
            const cell = this.cells[i];
            const v = this.board[i];
            cell.classList.toggle('is-black', v === BLACK);
            cell.classList.toggle('is-white', v === WHITE);
            cell.classList.toggle('is-legal', legal.has(i));
            cell.classList.toggle('is-last', i === this.lastMove);
            cell.classList.remove('is-placed', 'is-flipping');
            cell.style.removeProperty('--flip-delay');
            cell.disabled = !legal.has(i);
        }

        if (anim) {
            const r0 = (anim.placed / 8) | 0;
            const c0 = anim.placed % 8;
            const placedCell = this.cells[anim.placed];
            if (placedCell) {
                void placedCell.offsetWidth;
                placedCell.classList.add('is-placed');
            }
            for (const idx of anim.flips) {
                const fc = this.cells[idx];
                if (!fc) continue;
                const dist = Math.max(Math.abs(((idx / 8) | 0) - r0), Math.abs((idx % 8) - c0));
                fc.style.setProperty('--flip-delay', `${Math.min(240, dist * 45)}ms`);
                void fc.offsetWidth;
                fc.classList.add('is-flipping');
            }
            const clearEpoch = this.epoch;
            this.animTimer = setTimeout(() => {
                if (clearEpoch !== this.epoch) return;
                this.cells[anim.placed]?.classList.remove('is-placed');
                for (const idx of anim.flips) {
                    this.cells[idx]?.classList.remove('is-flipping');
                    this.cells[idx]?.style.removeProperty('--flip-delay');
                }
            }, 680);
        }

        this.renderRecord();
    }

    syncStatus() {
        if (!this.statusEl || !this.playing) return;
        const thinking = this.busy || this.turn === this.ai;
        this.statusEl.classList.toggle('is-thinking', thinking);
        if (thinking) {
            this.statusEl.textContent = 'AI 正在思考…';
            return;
        }
        const my = legalMoves(this.board, this.human).length;
        this.statusEl.textContent = my ? `轮到你了（黑）· 可落 ${my} 处` : '你无处可落，轮空';
    }

    getSession() {
        const { black, white } = countDiscs(this.board);
        const label = `你 ${black} : ${white} AI`;
        if (!this.playing) return { state: 'ended', detail: label, score: black, resultDetail: label };
        return { state: 'playing', detail: this.busy ? 'AI 正在思考…' : label, score: black };
    }

    fit() {
        const container = document.querySelector('.game-container.game-reversi');
        if (!container || !this.boardEl) return;
        const cs = getComputedStyle(container);
        const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
        const header = container.querySelector('.reversi-header');
        const balance = container.querySelector('.reversi-balance');
        const status = container.querySelector('.reversi-status');
        const controls = container.querySelector('.reversi-controls');
        const hint = container.querySelector('.reversi-instructions');
        const chromeH = [header, balance, status, controls, hint]
            .reduce((sum, el) => sum + (el?.offsetHeight || 0), 0);
        // 预留外框坐标边距与间距（frame padding 34px + 弹性间隙 40px）
        const availW = container.clientWidth - padX - 38;
        const availH = container.clientHeight - padY - chromeH - 74;
        const size = Math.max(220, Math.min(availW, availH, 490));
        container.style.setProperty('--reversi-board-size', `${Math.floor(size)}px`);
    }

    pause() { this.epoch++; clearTimeout(this.aiTimer); clearTimeout(this.animTimer); this.aiTimer = null; this.busy = false; }
    resume() { if (this.aiTurn) this.scheduleAI(); }
}

// ─── 跑分入口：纯规则对局，不碰 DOM ───
function simulateGame() {
    const W = readWeights();
    let board = initialBoard();
    let turn = BLACK;
    let steps = 0;
    while (steps < 120) {
        const moves = legalMoves(board, turn);
        if (!moves.length) {
            if (!legalMoves(board, opp(turn)).length) break;
            turn = opp(turn);
            steps++;
            continue;
        }
        let mv;
        if (turn === BLACK) {
            mv = searchBest(board, turn, W).move;
        } else {
            mv = moves[Math.floor(Math.random() * moves.length)];
        }
        board = applyMove(board, mv, turn);
        turn = opp(turn);
        steps++;
    }
    const { black, white } = countDiscs(board);
    return { score: black - white, steps, black, white };
}

const instance = new ReversiGame();

window.reversiGame = {
    getSession: () => instance.getSession(),
    fitReversi: () => instance.fit(),
    pause: () => instance.pause(),
    resume: () => instance.resume(),
    restart: () => instance.restart(),
    simulate: () => simulateGame(),
    _debug: { legalMoves, flipsAt, applyMove, initialBoard, countDiscs, searchBest, readWeights },
};

if (window.registerGame) window.registerGame('reversi', window.reversiGame);
