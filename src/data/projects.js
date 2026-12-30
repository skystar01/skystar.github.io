// 项目详情数据（展示层只读；改文案/截图/指标改这里即可）
// 训练曲线/实拍图的可替换空位见 ./metrics.js —— 有真实数据后改 metrics，不必重写本文件结构
import { flappyTraining, kaiwuEvidence, qaTraining, resolveChart } from './metrics.js';

export const projectData = {
  智能博弈算法: {
    icon: 'icon-chess',
    description:
      '【场景与目标】\n2025 腾讯开悟人工智能全球公开赛（智能体决策算法-中级赛道），作为星之队成员在两个月内构建能够自动寻路、道具收集并进行对抗博弈的强化学习智能体。\n\n【核心方案与取舍】\n基于 DQN / Target DQN / PPO 迭代策略：将稀疏任务结果拆解为稠密 Reward Shaping，配合状态特征归一化与冗余维度裁剪，提升训练初期探索效率与对抗稳定性。\n\n【踩坑与工程复盘】\n针对调参中出现的 Reward Hacking 与策略震荡，对照回合回放拆分主副奖励权重，定位过拟合特定局部路径的诱因后收敛出稳定策略。\n\n初赛：川渝地区二等奖（全国总榜第 4 名）\n复赛：全国第 9 名（证书编号：202501020009，2025 年 12 月颁发）',
    techStack: 'RL,DQN,PPO,PyTorch,Reward Shaping',
    level: '主秀 · RL',
    tags: ['强化学习', 'DQN', 'PPO', '竞赛获奖'],
    features: [
      '稀疏奖励转稠密 Reward Shaping 设计',
      '状态特征归一化与维度裁剪',
      'Reward Hacking 与策略震荡排查',
      'DQN / Target DQN / PPO 对照实验',
      '自动寻路、道具收集与对抗博弈',
      '团队协作与阶段性回放复盘',
    ],
    link: 'https://github.com/skystar01/my-created',
    linkLabel: '查看代码',
    metrics: [
      { k: '初赛全国', v: '#4' },
      { k: '复赛全国', v: '#9' },
      { k: '赛区奖项', v: '川渝二等奖' },
    ],
    // 详情轮播首张放真实证书, 成绩摘要图退到第二张, 避免打开就是重复的指标说明书
    screenshots: [kaiwuEvidence.awardSrc, kaiwuEvidence.statsSrc].filter(Boolean),
  },
  '工业边缘 AI 推理与自动辅助': {
    icon: 'icon-server',
    description:
      '【场景与目标】\n面向工业与智能建设数字化场景，在算力受限的边缘盒子上稳定承载多业务模型，并落地自动辅助化工作流（信息脱敏）。\n\n【核心方案与取舍】\n结合生产高容错要求，采用“确定性规则做安全边界 + AI 模型做感知/辅助决策”的混合架构；围绕模型导出、多任务共存时的显存/CPU 资源分配与接口封装保障 7×24 持续运行。\n\n【踩坑与工程复盘】\n相比纯离线实验，边缘现场更看重长时稳定性、异常降级和延迟可控；将排查流程标准化为可观测日志与输入校验门禁，避免单点模型异常拖垮整条业务链。',
    techStack: 'Edge,ONNX,Python,FastAPI,Docker,React',
    level: '生产工程',
    tags: ['边缘推理', '规则 + AI', '自动辅助'],
    features: [
      '算力盒子多业务模型共存与资源隔离',
      '确定性规则边界 + AI 辅助决策混合架构',
      'FastAPI 接口封装与 Docker 环境锁定',
      '输入校验门禁与异常降级机制',
      '7×24 长时运行日志观测与排障',
      'React 数字化业务界面联动落地',
    ],
    metrics: [
      { k: '部署环境', v: '边缘算力盒子' },
      { k: '架构模式', v: '规则 + AI 混合' },
      { k: '业务形态', v: '工业自动辅助' },
    ],
    screenshots: ['images/edge-inference-arch.svg'],
  },
  'Flappy Bird AI': {
    icon: 'icon-flappy',
    description:
      '【场景与目标】\n打通强化学习模型从 PyTorch 训练到浏览器静态站零后端推理的完整闭环，在网页游戏区可直接召唤本地 ONNX 智能体实时运行。\n\n【核心方案与取舍】\n采用 Dueling DQN（拆分 Value / Advantage 流）+ Prioritized Experience Replay（α / β 退火）+ 自定义 Reward Wrapper，导出为 139 KB 的 ONNX 模型，提供 onnxruntime-web 本地推理与 Flask API 双通道。\n\n【踩坑与工程复盘】\n1) 解决 onnxruntime-web WASM MIME 与子路径 404 问题：改用 new URL(\'../models/\', import.meta.url).href 稳定解析运行时路径；\n2) 对齐浏览器 Canvas 与 flappy_bird_gymnasium 的 12 维观测及缺失管道占位值（[1.0, 0.0, 1.0]）；\n3) 定位到网页端重力/起跳衰减与训练环境存在约 7 倍物理步长差异，并在实验台内置「Gym 对齐」vs「网页原版」切换，直观演示正常穿管推理与 Sim-to-Real 失配对照。',
    techStack: 'PyTorch,ONNX,RL,Canvas,Flask',
    level: '端到端部署',
    tags: ['Dueling DQN', 'PER', 'ONNX', '端侧推理'],
    features: [
      'Dueling DQN + PER 训练与 Checkpoint 管理',
      '139 KB ONNX 导出与浏览器本地推理',
      'WASM 子路径与 MIME 报错根因定位',
      '12 维观测对齐与缺失管道占位修正',
      '网页物理与训练仿真 7× 衰减差异诊断',
      'onnxruntime-web / Flask 双通道兼容',
    ],
    link: 'https://github.com/skystar01/skystar.github.io',
    linkLabel: '查看代码',
    playTarget: 'game',
    playLabel: '在本站试玩 AI',
    metrics: [
      { k: '策略网络', v: 'Dueling DQN + PER' },
      { k: '模型体积', v: '139 KB (ONNX)' },
      { k: '推理形态', v: '浏览器本地 WASM' },
    ],
    screenshots: [
      'images/flappy-pipeline.svg',
      resolveChart(flappyTraining, 'images/flappy-curve.svg'),
    ].filter(Boolean),
  },
  轻量中文对话模型: {
    icon: 'icon-chat',
    description:
      '【场景与目标】\n参考开源项目 minimind，从零跑通轻量级中文对话 Transformer 的预训练、SFT 与推理服务封装，建立对大模型底层训练流程的工程体感。\n\n【核心方案与取舍】\n完整覆盖语料清洗 → Tokenizer 配置 → 训练循环与显存调度 → FastAPI 推理封装全链路，而非直接调用第三方 API。\n\n【踩坑与工程复盘】\n在有限算力下直观验证了数据质量、上下文长度与参数规模的权衡关系；后续可在此流水线基础上平滑迁移至 LoRA / DPO / GRPO 后训练与自动化评测。',
    techStack: 'PyTorch,Transformer,NLP,FastAPI,Pipeline',
    level: '训练链路',
    tags: ['Transformer', '训练链路', 'FastAPI'],
    features: [
      '中文对话语料清洗与格式化管道',
      'Tokenizer 配置与训练样本构造',
      '轻量 Transformer 训练循环与显存调度',
      'Checkpoint 保存与多轮对话推理脚本',
      'FastAPI 接口封装与请求校验',
    ],
    link: 'https://github.com/skystar01/my-created',
    linkLabel: '查看代码',
    metrics: [
      { k: '模型形态', v: '轻量 Transformer' },
      { k: '链路覆盖', v: '数据 → 训练 → API' },
      { k: '服务封装', v: 'FastAPI' },
    ],
    screenshots: [resolveChart(qaTraining, 'images/qa-pipeline.svg')].filter(Boolean),
  },
};

export default projectData;
