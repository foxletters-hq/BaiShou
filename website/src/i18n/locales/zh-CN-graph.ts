import type { GraphStageMessages } from '../sections/graph';

export const zhCNGraph: GraphStageMessages = {
  eyebrow: '03 · 人生关系图谱',
  title: '人生关系图谱 · 看清人与事之间的脉络',
  badge: '内置图数据库',
  lead: '伙伴会从每天的日记与对话里，自动抽取人物、事件、地点、偏好与心情，连成一张只属于你的关系星系。提问时，它沿着关系边一跳一跳地寻路，把散落在不同日子里的记忆串回同一条线索。',
  points: [
    {
      title: '自动抽取，主次分明',
      desc: '人物与伙伴、关键事件、地点、长期偏好、情绪印记、日记锚点六类节点，按出现频次与关联强度分出主次。',
    },
    {
      title: '多跳寻路，找回隐含关联',
      desc: '沿「人物 → 事件 → 地点或偏好 → 原文日记」逐跳追溯，回答单靠关键词搜不到的问题。',
    },
    {
      title: '与向量检索互补',
      desc: '向量库按语义找「感觉相近」的片段，图谱按人和事的关系精确溯源，两者合力让回忆更完整。',
    },
  ],
  legend: {
    person: '人物与伙伴',
    event: '关键事件',
    place: '地点',
    preference: '长期偏好',
    emotion: '情绪印记',
    entry: '日记锚点',
  },
  demo: {
    windowTitle: '人生关系图谱 · 本地图数据库',
    status: '{nodes} 个节点 · {edges} 条关系边',
    hint: '悬停查看关联 · 拖拽节点 · 点击核心节点寻路',
    routeTag: '多跳寻路召回',
    hops: '{n} 跳',
    canvasLabel:
      '人生关系图谱示意：以「我」为中心，人物、事件、地点、偏好、情绪与日记锚点组成彩色星系，并演示沿关系边逐跳寻路、召回关联日记的过程。',
    nodes: {
      me: { label: '我' },
      latte: { label: 'Latte' },
      mom: { label: '妈妈' },
      dad: { label: '爸爸' },
      sister: { label: '姐姐' },
      dinner: { label: '周末家庭聚餐' },
      sunrise: { label: '初雪看日出' },
      release: { label: '白守 1.0 发布' },
      zhengzhou: { label: '郑州' },
      pier: { label: '海边长堤' },
      cafe: { label: '街角咖啡馆' },
      coffee: { label: '危地马拉手冲' },
      ride: { label: '夜间骑行' },
      huilatang: { label: '胡辣汤' },
      steady: { label: '踏实' },
      happy: { label: '开心' },
      entryFamily: { label: '2026-10-23.md' },
      entrySunrise: { label: '2026-11-18.md' },
      entryRelease: { label: '2026-11-26.md' },
      entryRide: { label: '2026-11-12.md' },
    },
    routes: {
      family: {
        tab: '和姐姐的周末聚餐',
        question: '上次和姐姐一起吃饭，都聊了些什么？',
        relations: ['家人', '一起参加', '桌上有', '记录于'],
        recall: '从「姐姐」跳到那次周末家庭聚餐，再顺着桌上那碗胡辣汤，找回 10 月 23 日日记里你们聊起的近况。',
      },
      sunrise: {
        tab: '初雪清晨的日出',
        question: '初雪那天早上，我们是在哪儿看的日出？',
        relations: ['朝夕陪伴', '一起守候', '发生在', '归档于'],
        recall: 'Latte 陪你守过那个初雪清晨，地点指向海边长堤，原文就落在 11 月 18 日的日记里。',
      },
      release: {
        tab: '发布那晚的庆祝',
        question: '白守 1.0 发布那天晚上，我去哪儿庆祝了？',
        relations: ['亲手打磨', '当晚去了', '点了一杯', '写进'],
        recall: '发布事件连着那家街角咖啡馆，常点的危地马拉手冲成了线索，最后回到 11 月 26 日写下的复盘。',
      },
      ride: {
        tab: '夜骑后的踏实感',
        question: '最近什么时候觉得特别踏实？',
        relations: ['每周坚持', '穿行于', '带来', '记录于'],
        recall: '夜间骑行穿过郑州的街道，日记里反复出现的「踏实」，把你带回 11 月 12 日那晚的记录。',
      },
    },
  },
};
