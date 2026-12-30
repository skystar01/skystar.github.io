// =============================================
// skill-sphere.js — 零依赖 3D 球面技能知识图谱
// 特性:
//  - Fibonacci 球面均匀分布 + 最近邻网格连线
//  - 静止时零 rAF: 仅在拖拽 / 悬停 / 聚焦动画期间按需唤醒,收敛后自动停帧
//  - 支持拖拽旋转(带惯性衰减)、点击节点平滑拉近聚焦并展示详情、点空白处退回
// =============================================
import { skillData } from './data/skills.js';
import { whenDomReady } from './dom-ready.js';

function initSkillSphere() {
    const host = document.getElementById('skillSphereHost');
    const panel = document.getElementById('panel-skills');
    if (!host || !panel) return;

    const entries = Object.entries(skillData);
    if (entries.length === 0) return;

    // ─── DOM 结构 ───
    host.innerHTML = `
        <div class="sphere-head">
            <span class="sphere-eyebrow">KNOWLEDGE GRAPH · 3D</span>
            <span class="sphere-hint">拖拽旋转 · 点击节点拉近 · 点空白处恢复</span>
        </div>
        <div class="sphere-stage">
            <canvas class="sphere-canvas" aria-label="3D 技能知识图谱"></canvas>
            <div class="sphere-detail" hidden>
                <button type="button" class="sphere-detail-close" aria-label="关闭详情">×</button>
                <div class="sphere-detail-badge"></div>
                <h4 class="sphere-detail-title"></h4>
                <p class="sphere-detail-desc"></p>
                <div class="sphere-detail-tags"></div>
            </div>
        </div>
    `;

    const canvas = host.querySelector('.sphere-canvas');
    const ctx = canvas.getContext('2d');
    const detailEl = host.querySelector('.sphere-detail');
    const detailBadge = host.querySelector('.sphere-detail-badge');
    const detailTitle = host.querySelector('.sphere-detail-title');
    const detailDesc = host.querySelector('.sphere-detail-desc');
    const detailTags = host.querySelector('.sphere-detail-tags');
    const detailClose = host.querySelector('.sphere-detail-close');
    const viewButtons = panel.querySelectorAll('.skills-view-btn');
    const groupsEl = panel.querySelector('.skills-groups');
    // 与 index.html 的默认 tab 保持一致: 首屏用分类清单, 3D 图谱按需唤醒
    let currentView = 'matrix';

    function isSphereActive() {
        return panel.classList.contains('active') && currentView === 'sphere' && !host.hidden;
    }

    // ─── Fibonacci 球面分布 ───
    const N = entries.length;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const nodes = entries.map(([name, info], i) => {
        const y = 1 - (i / Math.max(1, N - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = goldenAngle * i;
        return {
            name,
            info,
            x: Math.cos(theta) * r,
            y,
            z: Math.sin(theta) * r,
            sx: 0,
            sy: 0,
            sz: 0,
            scale: 1,
        };
    });

    // 每个节点连向最近的 3 个邻居，形成球面网格
    const edges = [];
    const edgeSet = new Set();
    for (let i = 0; i < N; i++) {
        const dists = [];
        for (let j = 0; j < N; j++) {
            if (i === j) continue;
            const dx = nodes[i].x - nodes[j].x;
            const dy = nodes[i].y - nodes[j].y;
            const dz = nodes[i].z - nodes[j].z;
            dists.push({ j, d: dx * dx + dy * dy + dz * dz });
        }
        dists.sort((a, b) => a.d - b.d);
        for (let k = 0; k < Math.min(3, dists.length); k++) {
            const j = dists[k].j;
            const key = i < j ? `${i}-${j}` : `${j}-${i}`;
            if (!edgeSet.has(key)) {
                edgeSet.add(key);
                edges.push([i, j]);
            }
        }
    }

    // ─── 状态 ───
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rotX = 0.22;
    let rotY = 0;
    let velX = 0;
    let velY = 0;
    let zoom = 1;
    let targetZoom = 1;
    let targetRotX = null;
    let targetRotY = null;
    let selectedNode = null;
    let hoveredNode = null;
    let dragging = false;
    let dragMoved = false;
    let lastX = 0;
    let lastY = 0;
    let rafId = null;
    // 收敛阈值: 惯性 / 缩放 / 聚焦角度都小于它时不再请求下一帧
    const EPS = 0.0008;

    function resize() {
        const rect = canvas.parentElement.getBoundingClientRect();
        const w = Math.max(300, Math.floor(rect.width));
        const h = Math.max(280, Math.floor(rect.height));
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        // 尺寸没变就不重设 canvas(重设会清空画布并丢弃 transform)
        if (w === width && h === height && ratio === dpr) return;
        width = w;
        height = h;
        dpr = ratio;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function showDetail(node) {
        selectedNode = node;
        targetZoom = 1.38;
        // 计算把该节点转到正前方 (0, 0, 1) 所需的目标角度
        const yaw = Math.atan2(-node.x, node.z);
        const pitch = Math.asin(Math.max(-1, Math.min(1, node.y)));
        targetRotY = yaw;
        targetRotX = pitch;

        detailBadge.textContent = node.info.level || '技能';
        detailTitle.textContent = node.name;
        detailDesc.textContent = node.info.description || '';
        detailTags.innerHTML = (node.info.tags || [])
            .map((t) => `<span>${t}</span>`)
            .join('');
        detailEl.hidden = false;
        requestFrame();
    }

    function clearDetail() {
        selectedNode = null;
        targetZoom = 1;
        targetRotX = null;
        targetRotY = null;
        detailEl.hidden = true;
        requestFrame();
    }

    function project() {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const radius = Math.min(width, height) * 0.34 * zoom;
        const fov = 3.2;

        const cosY = Math.cos(rotY);
        const sinY = Math.sin(rotY);
        const cosX = Math.cos(rotX);
        const sinX = Math.sin(rotX);

        for (const n of nodes) {
            // 绕 Y 轴旋转
            const x1 = n.x * cosY + n.z * sinY;
            const z1 = -n.x * sinY + n.z * cosY;
            // 绕 X 轴旋转
            const y2 = n.y * cosX - z1 * sinX;
            const z2 = n.y * sinX + z1 * cosX;

            const perspective = fov / (fov - z2);
            n.sx = cx + x1 * radius * perspective;
            n.sy = cy + y2 * radius * perspective;
            n.sz = z2;
            n.scale = perspective;
        }
    }

    function draw() {
        ctx.clearRect(0, 0, width, height);

        const cx = width * 0.5;
        const cy = height * 0.5;
        const rGlobe = Math.min(width, height) * 0.34 * zoom;

        // 0. GitHub Globe 风格：暗黑微发光轮廓光晕 + 经纬线参考环
        const halo = ctx.createRadialGradient(cx, cy, rGlobe * 0.25, cx, cy, rGlobe * 1.18);
        halo.addColorStop(0, 'rgba(99, 102, 241, 0.16)');
        halo.addColorStop(0.75, 'rgba(56, 189, 248, 0.05)');
        halo.addColorStop(1, 'rgba(9, 9, 11, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(cx, cy, rGlobe * 1.18, 0, Math.PI * 2);
        ctx.fill();

        // 球体最外圈细轮廓
        ctx.beginPath();
        ctx.arc(cx, cy, rGlobe * 1.02, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // 赤道椭圆虚线环（随 rotX 倾角变化）
        ctx.save();
        ctx.translate(cx, cy);
        ctx.beginPath();
        ctx.ellipse(0, 0, rGlobe * 1.02, Math.max(4, Math.abs(Math.sin(rotX)) * rGlobe * 1.02), 0, 0, Math.PI * 2);
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();

        // 1. 绘制球面网格连线
        for (const [i, j] of edges) {
            const a = nodes[i];
            const b = nodes[j];
            const depth = (a.sz + b.sz) * 0.5;
            const isHighlighted =
                selectedNode && (a === selectedNode || b === selectedNode);
            const alpha = isHighlighted
                ? 0.78
                : Math.max(0.06, Math.min(0.26, (depth + 1) * 0.13));

            ctx.beginPath();
            ctx.moveTo(a.sx, a.sy);
            ctx.lineTo(b.sx, b.sy);
            ctx.strokeStyle = isHighlighted
                ? `rgba(56, 189, 248, ${alpha})`
                : `rgba(129, 140, 248, ${alpha})`;
            ctx.lineWidth = isHighlighted ? 1.6 : 0.8;
            ctx.stroke();
        }

        // 2. 按 z 深度从后往前绘制节点
        const sorted = [...nodes].sort((a, b) => a.sz - b.sz);
        for (const n of sorted) {
            const frontness = (n.sz + 1) * 0.5; // 0(背) -> 1(正前)
            const isSelected = n === selectedNode;
            const isHovered = n === hoveredNode;
            const isConnected = selectedNode && edges.some(
                ([i, j]) => (nodes[i] === selectedNode && nodes[j] === n) || (nodes[j] === selectedNode && nodes[i] === n)
            );
            const baseAlpha = isSelected || isHovered || isConnected ? 1 : 0.25 + frontness * 0.75;
            const r = (isSelected ? 7.5 : isHovered ? 6 : isConnected ? 5 : 3 + frontness * 2.4) * Math.min(1.25, zoom * 0.9);

            // 节点外圈微光（正面节点 & 选中节点）
            if (frontness > 0.65 || isSelected || isHovered) {
                ctx.beginPath();
                ctx.arc(n.sx, n.sy, r + (isSelected ? 5 : 3), 0, Math.PI * 2);
                ctx.fillStyle = isSelected
                    ? 'rgba(56, 189, 248, 0.28)'
                    : 'rgba(99, 102, 241, 0.24)';
                ctx.fill();
            }

            // 节点圆点
            ctx.beginPath();
            ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
            ctx.fillStyle = isSelected
                ? `rgba(56, 189, 248, ${baseAlpha})`
                : isConnected
                    ? `rgba(56, 189, 248, 0.88)`
                    : `rgba(165, 180, 252, ${baseAlpha})`;
            ctx.fill();

            // 标签文字（悬停/选中时带暗黑毛玻璃胶囊底，避免被线穿过）
            // 标签此前只有 10~12.5px, 在 480px 舞台上偏小; 提到 12~15px 并同步放大胶囊
            const fontSize = Math.round(12 + frontness * 3);
            ctx.font = `${isSelected || isHovered ? '600' : '500'} ${fontSize}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
            const labelY = n.sy - r - 12;
            if (isSelected || isHovered) {
                const tw = ctx.measureText(n.name).width;
                const pw = tw + 18;
                const ph = 24;
                ctx.fillStyle = 'rgba(17, 18, 23, 0.92)';
                ctx.strokeStyle = isSelected ? '#38bdf8' : '#818cf8';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.roundRect(n.sx - pw / 2, labelY - ph / 2, pw, ph, 10);
                ctx.fill();
                ctx.stroke();
            }
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isSelected
                ? '#38bdf8'
                : isHovered
                    ? '#e0e7ff'
                    : `rgba(244, 244, 245, ${0.22 + frontness * 0.78})`;
            ctx.fillText(n.name, n.sx, labelY);
        }
    }

    // 是否还有「值得继续动」的量: 没有就停帧,避免技能页常驻 rAF
    function needsFrame() {
        if (Math.abs(velX) > EPS || Math.abs(velY) > EPS) return true;
        if (Math.abs(targetZoom - zoom) > EPS) return true;
        if (selectedNode && targetRotY !== null && targetRotX !== null) {
            let dy = targetRotY - rotY;
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            return Math.abs(dy) > EPS || Math.abs(targetRotX - rotX) > EPS;
        }
        return false;
    }

    function step() {
        rafId = null;
        if (!isSphereActive()) return;

        zoom += (targetZoom - zoom) * 0.1;

        if (selectedNode && targetRotY !== null && targetRotX !== null) {
            // 平滑插值到选中节点正面
            let dy = targetRotY - rotY;
            while (dy > Math.PI) dy -= Math.PI * 2;
            while (dy < -Math.PI) dy += Math.PI * 2;
            rotY += dy * 0.12;
            rotX += (targetRotX - rotX) * 0.12;
        } else if (!dragging) {
            // 拖拽惯性自然衰减到零,不再回归常驻自转
            rotY += velY;
            rotX += velX;
            velY *= 0.94;
            velX *= 0.94;
            if (Math.abs(velY) < EPS) velY = 0;
            if (Math.abs(velX) < EPS) velX = 0;
        }

        project();
        draw();
        if (needsFrame()) rafId = requestAnimationFrame(step);
    }

    // 按需唤醒: 交互事件只在静止时请求一帧,后续由 needsFrame 决定是否续帧
    function requestFrame() {
        if (rafId === null && isSphereActive()) {
            resize();
            rafId = requestAnimationFrame(step);
        }
    }

    function findNodeAt(x, y) {
        let best = null;
        let bestDist = 26 * 26;
        for (const n of nodes) {
            const dx = n.sx - x;
            const dy = n.sy - y;
            const d2 = dx * dx + dy * dy;
            if (d2 < bestDist && n.sz > -0.25) {
                bestDist = d2;
                best = n;
            }
        }
        return best;
    }

    // ─── 指针交互 ───
    canvas.addEventListener('pointerdown', (e) => {
        dragging = true;
        dragMoved = false;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        requestFrame();
    });

    canvas.addEventListener('pointermove', (e) => {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        if (dragging) {
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;
            if (Math.abs(dx) > 2 || Math.abs(dy) > 2) dragMoved = true;
            if (dragMoved && selectedNode) clearDetail();
            rotY += dx * 0.006;
            rotX = Math.max(-1.2, Math.min(1.2, rotX + dy * 0.006));
            velY = dx * 0.0025;
            velX = dy * 0.0025;
            lastX = e.clientX;
            lastY = e.clientY;
            requestFrame();
            return;
        }

        // 仅在悬停目标变化时请求重绘(胶囊底 / 高亮节点),避免每次 move 都唤醒
        const hit = findNodeAt(x, y);
        if (hit !== hoveredNode) {
            hoveredNode = hit;
            requestFrame();
        }
        canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
    });

    canvas.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        if (!dragMoved) {
            const rect = canvas.getBoundingClientRect();
            const hit = findNodeAt(e.clientX - rect.left, e.clientY - rect.top);
            if (hit) showDetail(hit);
            else clearDetail();
        }
    });

    detailClose.addEventListener('click', (e) => {
        e.stopPropagation();
        clearDetail();
    });

    viewButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const view = btn.dataset.view;
            if (!view || view === currentView) return;
            currentView = view;
            viewButtons.forEach((b) => {
                const active = b === btn;
                b.classList.toggle('active', active);
                b.setAttribute('aria-selected', String(active));
            });
            const showSphere = view === 'sphere';
            host.hidden = !showSphere;
            if (groupsEl) groupsEl.hidden = showSphere;
            if (showSphere) {
                resize();
                requestFrame();
            } else {
                clearDetail();
            }
        });
    });

    window.addEventListener('resize', () => {
        if (!isSphereActive()) return;
        resize();
        requestFrame();
    });

    // 仅在 #panel-skills 激活且处于 3D 视图时唤醒;切走后 step 自行停帧
    new MutationObserver(requestFrame).observe(panel, { attributes: true, attributeFilter: ['class'] });

    requestFrame();
}

whenDomReady(initSkillSphere);
