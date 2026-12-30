// 技能弹窗数据（key 与 index.html .skill-item 里的名称文案一致）
export const skillData = {
  强化学习: {
    icon: 'icon-rl',
    description:
      'DQN / Target DQN / PPO 实战；聚焦状态表示、Reward Shaping、策略收敛诊断与自博弈/对抗调优。',
    level: '核心方向',
    tags: ['DQN / PPO', 'Reward Shaping', '策略诊断'],
    features: [
      'DQN / Target DQN / PPO 算法实现与调优',
      '稠密奖励设计与 Reward Hacking 排查',
      '状态特征归一化、裁剪与动作空间建模',
      '对抗策略迭代与阶段性评估复盘',
    ],
    projects: [
      { name: '智能博弈算法', desc: '腾讯开悟竞赛 · 全国初赛 #4 / 复赛 #9', link: '#' },
      { name: 'Flappy Bird AI', desc: 'Dueling DQN + PER 训练与浏览器部署', link: '#' },
    ],
    exploring: ['GRPO / Agentic RL', '多智能体自博弈'],
  },
  PyTorch: {
    icon: 'icon-flame',
    description:
      '端到端模型研发与训练主力框架，覆盖 Dueling DQN、轻量 Transformer 训练循环、梯度裁剪、Checkpoint 调度与权重导出。',
    level: '核心方向',
    tags: ['深度学习', '训练循环', '模型导出'],
    features: [
      'Dueling DQN 与 PER 回放训练流程实现',
      '轻量 Transformer 预训练与推理脚本构建',
      'Huber Loss / 梯度裁剪 / Target 网络同步',
      'Checkpoint 管理、续训与 ONNX 导出校验',
    ],
    projects: [
      { name: '智能博弈算法', desc: 'Dueling DQN / PPO 训练主框架', link: '#' },
      { name: 'Flappy Bird AI', desc: '自定义训练循环与权重导出', link: '#' },
      { name: '轻量中文对话模型', desc: '轻量 Transformer 训练与推理', link: '#' },
    ],
    exploring: ['FSDP / DDP 分布式训练', 'LoRA / QLoRA 后训练'],
  },
  模型训练: {
    icon: 'icon-brain',
    description:
      '完整数据清洗、特征构造、训练循环、Loss/Reward 监控与消融评估链路，坚持以可量化验证驱动迭代而非盲调。',
    level: '核心方向',
    tags: ['训练链路', '消融验证', '特征工程'],
    features: [
      '数据清洗、Tokenizer 配置与样本构建',
      '训练循环调度、显存与算力资源权衡',
      'Loss / Reward 曲线监控与异常定位',
      '基于对照实验与验证指标推进策略迭代',
    ],
    projects: [
      { name: '智能博弈算法', desc: '多轮 Reward 与特征工程迭代', link: '#' },
      { name: 'Flappy Bird AI', desc: 'Gym 环境到 checkpoint 完整链路', link: '#' },
      { name: '轻量中文对话模型', desc: '数据 → 训练 → 服务全流程', link: '#' },
    ],
    exploring: ['可验证奖励 (RLVR)', '自动化评测 Evals'],
  },
  'AI Agent': {
    icon: 'icon-robot',
    description:
      '面向游戏决策与工业自动辅助的智能体设计：状态机/规则兜底与策略模型协同、多步工具编排与异常处理。',
    level: '核心方向',
    tags: ['决策智能体', '规则 + AI', '工具编排'],
    features: [
      '确定性规则边界与策略模型的混合协同架构',
      '多步任务状态流转、工具调用与异常降级',
      '游戏环境观测映射与实时动作决策闭环',
      '端侧/浏览器本地可验证智能体原型搭建',
    ],
    projects: [
      { name: '智能博弈算法', desc: '自动寻路、道具收集与对抗智能体', link: '#' },
      { name: '工业边缘 AI 推理与自动辅助', desc: '规则兜底 + 模型辅助生产落地', link: '#' },
      { name: '本站交互实验台', desc: 'Flappy DQN / 概率扫雷 / 博弈搜索', link: '#panel-game' },
    ],
    exploring: ['长程记忆与上下文工程', 'Agent 轨迹评测'],
  },
  'ONNX 推理': {
    icon: 'icon-wave',
    description:
      'PyTorch → ONNX 模型导出、算子兼容排查、逐动作等价性校验与 onnxruntime-web 浏览器本地推理部署。',
    level: '工程实践',
    tags: ['ONNX', '浏览器推理', '等价校验'],
    features: [
      'PyTorch checkpoint 到 ONNX 静态图导出',
      '导出后数值与逐动作输出等价性核对',
      'onnxruntime-web WASM 路径与子路径部署排查',
      '前端本地推理与后端 API 双通道衔接',
    ],
    projects: [
      { name: 'Flappy Bird AI', desc: '139 KB ONNX 模型浏览器本地推理', link: '#' },
      { name: '工业边缘 AI 推理与自动辅助', desc: '受限算力环境模型导出与部署', link: '#' },
    ],
    exploring: ['INT8 / FP16 量化压缩', 'ONNX Runtime C++ / WebGPU'],
  },
  边缘部署: {
    icon: 'icon-cube',
    description:
      '面向工业算力盒子的受限资源部署实践：多业务模型共存、内存与推理耗时控制、7×24 长期运行稳定性排查。',
    level: '工程实践',
    tags: ['算力盒子', '多模型调度', '稳定性'],
    features: [
      '受限显存/CPU 下的多业务模型并发共存',
      '推理延迟、内存占用与长时稳定性治理',
      '输入校验门禁与异常降级防止链路级联失败',
      '现场日志观测与部署流程标准化',
    ],
    projects: [
      { name: '工业边缘 AI 推理与自动辅助', desc: '工业与智能建设数字化场景生产落地', link: '#' },
    ],
    exploring: ['TensorRT 加速', '吞吐与延迟压测体系'],
  },
  Python: {
    icon: 'icon-python',
    description:
      '数据管道（pandas / numpy）、PyTorch 训练、自动化脚本与推理后端主力语言，注重模块化、可复现与异常隔离。',
    level: '主力语言',
    tags: ['数据管道', '训练工程', '推理后端'],
    features: [
      'pandas / numpy 向量化特征与日志处理',
      'PyTorch 训练框架与可复现实验脚本',
      'FastAPI / Flask 推理接口与异常隔离',
      '模型验证、批量评测与自动化工具脚本',
    ],
    projects: [
      { name: '智能博弈算法', desc: '环境交互、特征工程与训练脚本', link: '#' },
      { name: '工业边缘 AI 推理与自动辅助', desc: '业务处理与推理服务封装', link: '#' },
      { name: 'Flappy Bird AI', desc: 'Gym 训练与 Flask 推理后端', link: '#' },
      { name: '轻量中文对话模型', desc: '语料清洗、训练与接口服务', link: '#' },
    ],
    exploring: ['asyncio 高并发推理', 'Polars 高效数据处理'],
  },
  服务与容器: {
    icon: 'icon-server',
    description:
      'FastAPI / Flask 推理服务封装、Docker 环境隔离与复现、Linux 远程训练与线上日志排查、SQL 业务数据对接。',
    level: '工程实践',
    tags: ['FastAPI', 'Docker', 'Linux'],
    features: [
      'FastAPI / Flask 异步与 REST 推理接口封装',
      'Docker 镜像构建与训练/推理环境依赖锁定',
      'Linux / WSL 远程训练、进程与日志故障定位',
      'SQL 业务表结构对接与数据查询处理',
    ],
    projects: [
      { name: '工业边缘 AI 推理与自动辅助', desc: '边缘服务容器化与现场运维排查', link: '#' },
      { name: 'Flappy Bird AI', desc: 'Flask 本地推理 API', link: '#' },
      { name: '轻量中文对话模型', desc: 'FastAPI 对话推理服务', link: '#' },
    ],
    exploring: ['vLLM / SGLang 推理服务', 'CI/CD 自动化评测门禁'],
  },
  JavaScript: {
    icon: 'icon-js',
    description:
      '原生 ES Modules 架构、Web Worker 异步推理隔离、状态管理与交互式算法可视化工具构建。',
    level: '工程实践',
    tags: ['ES Modules', 'Web Worker', '交互可视化'],
    features: [
      '模块化前端架构与按需动态 import 拆分',
      'Web Worker 异步搜索/推理隔离主线程',
      '状态持久化、路由联动与无障碍交互封装',
      '面向算法解释与调试的实时面板开发',
    ],
    projects: [
      { name: '本站', desc: '模块化架构、路由联动与 3D 图谱', link: '#' },
      { name: 'Flappy Bird AI', desc: '前端状态映射与本地 ONNX 调用', link: '#' },
    ],
    exploring: ['TypeScript', 'WebGPU Compute'],
  },
  Canvas: {
    icon: 'icon-brush',
    description:
      '实时状态渲染、决策热力图可视化、高分屏适配与按需帧调度（静止零 rAF）。',
    level: '工程实践',
    tags: ['实时渲染', '热力图', '按需调度'],
    features: [
      '3D 投影球面知识图谱与交互缩放聚焦',
      '按需 requestAnimationFrame 调度与静止零开销',
      '高分屏 DPR 适配与决策概率热力图绘制',
      '算法策略回放与实时观测反馈画面',
    ],
    projects: [
      { name: 'Flappy Bird AI', desc: '实时游戏渲染与 AI 决策闭环', link: '#' },
      { name: '本站交互实验台', desc: '策略可视化与交互演示舞台', link: '#panel-game' },
    ],
    exploring: ['OffscreenCanvas', 'WebGL 数据可视化'],
  },
  React: {
    icon: 'icon-react',
    description:
      '业务数字化系统前端组件化开发，熟悉 Hooks 状态流转与数据面板交互落地。',
    level: '工作应用',
    tags: ['组件化', 'Hooks', '业务系统'],
    features: [
      '业务界面组件抽象与可复用布局封装',
      'useState / useEffect 状态与副作用管理',
      '后端推理结果与业务表单状态联动',
      '数字化控制台交互细节与异常反馈',
    ],
    projects: [
      { name: '工业边缘 AI 推理与自动辅助', desc: '数字化业务前端界面开发', link: '#' },
    ],
    exploring: ['Zustand 状态管理', '可视化诊断工作台'],
  },
  Vite: {
    icon: 'icon-bolt',
    description:
      '模块化构建、按需动态 import 懒加载、静态资源打包策略与零后端 GitHub Pages 交付。',
    level: '工程实践',
    tags: ['模块化构建', '代码分割', '静态部署'],
    features: [
      'ES Modules 开发服务与相对 base 子路径部署',
      '按需懒加载 chunk 与无用体积剔除',
      '自定义插件处理静态模型与资源拷贝',
      '配合 CI 构建校验保障发布一致性',
    ],
    projects: [
      { name: '本站', desc: 'Vite 构建与 GitHub Pages 静态交付', link: '#' },
    ],
    exploring: ['构建产物分包优化', '静态化实验手记管线'],
  },
};

export default skillData;
