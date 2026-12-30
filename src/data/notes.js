// Lab Notes（实验手记）结构化数据：零后端静态直出，支持深链 #/notes/<slug>
export const NOTE_CATEGORIES = ['all', '推理部署', '算法工程', '边缘部署'];

export const labNotes = [
  {
    slug: 'flappy-onnx-postmortem',
    featured: true,
    category: '推理部署',
    date: '2026-12',
    readTime: '4 min',
    title: '把 PyTorch DQN 搬进静态网页：ONNX WASM 路径、12 维观测对齐与 7× 物理衰减复盘',
    summary:
      '在无后端的 GitHub Pages 子路径部署 139 KB Dueling DQN 权重时，依次定位并拆解 WASM MIME 魔数报错、观测空间哨兵值越界与跨环境 7× 物理步长失配。',
    tags: ['ONNX Runtime Web', 'WASM', 'Dueling DQN', 'Sim-to-Real'],
    cta: {
      label: '打开 Flappy 推理探针',
      route: { panel: 'game', game: 'flappy' },
    },
    sections: [
      {
        heading: '1. 故障一：WASM 魔数报错 found 3c 21 44 4f（本质是 HTML 404）',
        paragraphs: [
          '首次在 GitHub Pages 子路径加载 onnxruntime-web 时，浏览器报错 WebAssembly.instantiate(): expected magic word 00 61 73 6d, found 3c 21 44 4f @+0。',
          '直接看十六进制魔数就能定位根因：00 61 73 6d 是合法 WASM 文件头（\\0asm），而 3c 21 44 4f 其实是 <!DO——说明请求落到了 HTML 404 回退页，而不是 public/models/ 下的 .wasm 产物。此前用 document.baseURI 拼接 wasmPaths，在无尾斜杠子路径和 dev 环境下解析出错。',
          '改用 import.meta.url 相对当前 chunk 推导绝对 URL，并固定 numThreads = 1（GitHub Pages 无 COOP/COEP 响应头，无法启用 SharedArrayBuffer 多线程），彻底消除路径与 MIME 异常。',
        ],
        code: `const WASM_DIR = new URL('../models/', import.meta.url).href;
const MODEL_URL = new URL('../models/flappy-dqn.onnx', import.meta.url).href;

function createContext() {
  return import('onnxruntime-web').then(async (ort) => {
    ort.env.wasm.numThreads = 1; // 兼容无 COOP/COEP 的静态托管
    ort.env.wasm.wasmPaths = WASM_DIR;
    const session = await ort.InferenceSession.create(MODEL_URL);
    return { ort, session };
  });
}`,
      },
      {
        heading: '2. 故障二：模型加载成功却直坠地面——观测维度与哨兵值错位',
        paragraphs: [
          '模型跑起来后，小鸟却连续输出 action = 0 直接掉到地面。逐项核对训练环境 flappy_bird_gymnasium 与网页端 getGameState() 后发现两处严重错位：一是管道顺序错放了已通过的 lastPassedPipe，二是原始像素未按 Box(-1, 1) 归一化，且缺少第二根管道时占位值 x = width + 200 归一化后高达 1.5（超出训练分布）。',
          '将观测槽位严格对齐为 [nextPipe, nextNextPipe, 3rdPipe, birdY, vel, rot]，并将缺失管道统一回填为 gymnasium 的哨兵值 [1.0, 0.0, 1.0]，推理行为才恢复到预期区间。',
        ],
        table: {
          headers: ['观测槽位', '网页原始 state', 'flappy_bird_gymnasium 对齐值'],
          rows: [
            ['[0-2]', 'raw[0-2] 为 lastPassedPipe', 'nextPipe: [x/W, topY/H, botY/H]'],
            ['[3-5]', 'raw[6-8] 无第 2 根时 x=W+200 (1.5)', '无第 2 根回填哨兵 [1.0, 0.0, 1.0]'],
            ['[6-8]', '未使用第 3 根槽位', '固定占位 [1.0, 0.0, 1.0]'],
            ['[9-11]', '像素 y / 速度 lift=-2.5 / 弧度角', 'y/H · vel*(0.9/2.5) · 上扬为大的旋转角'],
          ],
        },
      },
      {
        heading: '3. 故障三：持续拍翅撞顶——约 7× 物理衰减差（Sim-to-Real Gap）',
        paragraphs: [
          '状态对齐后在 Python onnxruntime 中做离线 rollout 复现，发现小鸟起飞后自第 45 帧（y = 197.9）起连续输出 act = 1，直至第 120 帧撞上天花板。根因在于网页端物理（lift = -2.5、gravity = 0.04，需 62.5 帧速度归零）与训练环境（lift = -9、gravity = +1，仅 9 帧归零）存在约 7 倍衰减速率差。',
          '这是最典型的跨环境失配（sim-to-real gap）。后续收敛方案很明确，二选一即可：把网页物理参数严格对齐 gymnasium；或用匹配网页物理的 Python 环境微调 checkpoint 后重导出 ONNX。',
          '当前已在实验台实现「Gym 对齐」vs「网页原版」一键切换：前者在浏览器中逐帧复刻 flappy_bird_gymnasium 30Hz 动力学与 12 维观测（同一份 139 KB 权重即可正常穿管刷分），后者保留原始网页物理用于现场复现 7× Sim-to-Real 失配。',
        ],
      },
    ],
  },
  {
    slug: 'mine-solver-calibration',
    category: '算法工程',
    date: '2026-12',
    readTime: '3 min',
    title: '概率扫雷三层求解器：从局部规则到分量枚举与全局雷数 DP 的校准验证',
    summary:
      '将未知边界拆分为独立连通分量枚举，再结合全局剩余雷数 DP 输出后验踩雷概率，并通过离线校验脚本量化 Brier Score、分桶校准误差与毫秒级求解耗时。',
    tags: ['约束求解', '动态规划', '概率校准', '离线回归'],
    cta: {
      label: '体验概率扫雷热力图',
      route: { panel: 'game', game: 'mine' },
    },
    sections: [
      {
        heading: '1. 为什么局部规则不够用',
        paragraphs: [
          '普通扫雷辅助只看单格邻域的“雷数 = 未知格数”或“标旗已满”，一旦遇到交叉约束或残局剩余雷数博弈就会卡死。',
          '本站的概率扫雷求解器按三层递进：第一层用确定性局部规则快速消解必安全/必雷格；第二层将未解边界拆分为互不耦合的连通分量并回溯枚举合法布雷方案；第三层引入全局剩余雷数动态规划（DP）组合各分量权重，输出每个未知格的后验踩雷概率。',
        ],
      },
      {
        heading: '2. 用离线回归脚本验证，而不是靠体感',
        paragraphs: [
          '为了确保热力图不是“看起来像概率”，仓库内配备了 tools/verify-mine-solver.mjs，每次运行 npm test 都会自动回归校验确定性误判、首点安全、概率分桶校准和求解耗时。',
        ],
        table: {
          headers: ['校验维度', '验证方式', '实际回归结果'],
          rows: [
            ['确定性结论正确性', 'hard 60 局全量检查', '判安全却是雷 0 例 / 判雷却安全 0 例'],
            ['首点安全约束', '400 次布雷随机校验', '违例 0 例'],
            ['概率校准（Brier）', 'hard 60 局未知格（0.25 为盲猜）', '约 0.175 – 0.181，显著优于无信息基线'],
            ['求解性能', 'hard 60 局平均 / 高级盘面 40 次', '平均约 0.12 – 0.27 ms（最慢 < 2 ms）'],
          ],
        },
      },
      {
        heading: '3. 工程迁移启示',
        paragraphs: [
          '这套“约束求解 + 离线校准回归”的工程习惯可直接迁移到 AI Agent 与强化学习的评测体系（Evals）：比起主观感觉“好像更聪明了”，把确定性红线、分桶误差与耗时压测放进自动命令，迭代决策才真正站得住脚。',
        ],
      },
    ],
  },
  {
    slug: 'edge-box-hybrid-architecture',
    category: '边缘部署',
    date: '2026-12',
    readTime: '3 min',
    title: '受限算力盒子的工程笔记：为什么工业自动辅助必须走“规则兜底 + AI 决策”混合架构',
    summary:
      '基于工业与智能建设数字化现场落地经验（脱敏），复盘受限边缘盒子在多模型共存、异常降级与确定性安全边界上的架构取舍。',
    tags: ['边缘部署', '算力盒子', '规则 + AI', '可观测性'],
    cta: {
      label: '查看边缘推理项目复盘',
      route: { panel: 'projects', project: '工业边缘 AI 推理与自动辅助' },
    },
    sections: [
      {
        heading: '1. 离线指标与边缘现场的三重落差',
        paragraphs: [
          '在实验室单卡上跑出漂亮指标并不代表能上线。工业与智能建设数字化场景通常面对三类硬约束：边缘算力盒子同时跑多个业务模型时的 CPU/显存争抢、现场多源输入的脏数据与抖动，以及 7×24 小时无人值守的稳定性要求。',
          '此时“再换一个更大的模型”往往是负优化，真正决定系统能否交付的，是导出格式兼容性、资源隔离策略、异常输入拦截与长期运行的可观测性。',
        ],
      },
      {
        heading: '2. 为什么坚持“确定性规则兜底 + 模型辅助决策”',
        paragraphs: [
          '无论是工业自动辅助还是商业游戏 AI（行为树/状态机包住 RL 策略与小模型），高容错系统都忌讳让概率模型直接接管执行权。分层边界清晰后，业务下限由规则保住，效率上限由模型拉升。',
        ],
        table: {
          headers: ['架构层级', '核心职责', '容错与设计原则'],
          rows: [
            ['确定性规则层', '输入校验、安全阈值、状态兜底', '显式可解释，杜绝模型输出越界'],
            ['模型推理层', '感知识别、候选排序、自动辅助建议', 'ONNX 导出校验，受限并发与超时控制'],
            ['可观测与降级层', '结构化日志、耗时监控、异常旁路', '单点模型故障不拖垮整条业务链路'],
          ],
        },
      },
      {
        heading: '3. 可迁移的通用工程底盘',
        paragraphs: [
          '受限盒子上的每一条约束——低延迟、控内存、有日志、可降级、先验边界再执行——放在高并发游戏 Bot 推理或生产级 Agent 工程里依然成立。把这些工程细节沉淀下来，是比追逐某个短期框架更保值的能力。',
        ],
      },
    ],
  },
];

export function findNoteBySlug(slug) {
  if (!slug) return null;
  return labNotes.find((note) => note.slug === slug) || null;
}

export default labNotes;
