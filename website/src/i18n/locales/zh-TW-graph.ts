import type { GraphStageMessages } from '../sections/graph';

export const zhTWGraph: GraphStageMessages = {
  eyebrow: '03 · 人生關係圖譜',
  title: '人生關係圖譜 · 看清人與事之間的脈絡',
  badge: '內建圖資料庫',
  lead: '夥伴會從每天的日記與對話裡，自動擷取人物、事件、地點、偏好與心情，連成一張只屬於你的關係星系。提問時，它沿著關係邊一跳一跳地尋路，把散落在不同日子裡的記憶串回同一條線索。',
  points: [
    {
      title: '自動擷取，主次分明',
      desc: '人物與夥伴、關鍵事件、地點、長期偏好、情緒印記、日記錨點六類節點，依出現頻率與關聯強度分出主次。',
    },
    {
      title: '多跳尋路，找回隱含關聯',
      desc: '沿「人物 → 事件 → 地點或偏好 → 原文日記」逐跳追溯，回答單靠關鍵字搜不到的問題。',
    },
    {
      title: '與向量檢索互補',
      desc: '向量庫依語意找「感覺相近」的片段，圖譜依人和事的關係精確溯源，兩者合力讓回憶更完整。',
    },
  ],
  legend: {
    person: '人物與夥伴',
    event: '關鍵事件',
    place: '地點',
    preference: '長期偏好',
    emotion: '情緒印記',
    entry: '日記錨點',
  },
  demo: {
    windowTitle: '人生關係圖譜 · 本機圖資料庫',
    status: '{nodes} 個節點 · {edges} 條關係邊',
    hint: '懸停查看關聯 · 拖曳節點 · 點擊核心節點尋路',
    routeTag: '多跳尋路召回',
    hops: '{n} 跳',
    canvasLabel:
      '人生關係圖譜示意：以「我」為中心，人物、事件、地點、偏好、情緒與日記錨點組成彩色星系，並示範沿關係邊逐跳尋路、召回相關日記的過程。',
    nodes: {
      me: { label: '我' },
      latte: { label: 'Latte' },
      mom: { label: '媽媽' },
      dad: { label: '爸爸' },
      sister: { label: '姊姊' },
      dinner: { label: '週末家庭聚餐' },
      sunrise: { label: '初雪看日出' },
      release: { label: '白守 1.0 發布' },
      zhengzhou: { label: '鄭州' },
      pier: { label: '海邊長堤' },
      cafe: { label: '街角咖啡館' },
      coffee: { label: '瓜地馬拉手沖' },
      ride: { label: '夜間騎行' },
      huilatang: { label: '胡辣湯' },
      steady: { label: '踏實' },
      happy: { label: '開心' },
      entryFamily: { label: '2026-10-23.md' },
      entrySunrise: { label: '2026-11-18.md' },
      entryRelease: { label: '2026-11-26.md' },
      entryRide: { label: '2026-11-12.md' },
    },
    routes: {
      family: {
        tab: '和姊姊的週末聚餐',
        question: '上次和姊姊一起吃飯，都聊了些什麼？',
        relations: ['家人', '一起參加', '桌上有', '記錄於'],
        recall: '從「姊姊」跳到那次週末家庭聚餐，再順著桌上那碗胡辣湯，找回 10 月 23 日日記裡你們聊起的近況。',
      },
      sunrise: {
        tab: '初雪清晨的日出',
        question: '初雪那天早上，我們是在哪裡看的日出？',
        relations: ['朝夕陪伴', '一起守候', '發生在', '歸檔於'],
        recall: 'Latte 陪你守過那個初雪清晨，地點指向海邊長堤，原文就落在 11 月 18 日的日記裡。',
      },
      release: {
        tab: '發布那晚的慶祝',
        question: '白守 1.0 發布那天晚上，我去哪裡慶祝了？',
        relations: ['親手打磨', '當晚去了', '點了一杯', '寫進'],
        recall: '發布事件連著那家街角咖啡館，常點的瓜地馬拉手沖成了線索，最後回到 11 月 26 日寫下的復盤。',
      },
      ride: {
        tab: '夜騎後的踏實感',
        question: '最近什麼時候覺得特別踏實？',
        relations: ['每週堅持', '穿行於', '帶來', '記錄於'],
        recall: '夜間騎行穿過鄭州的街道，日記裡反覆出現的「踏實」，把你帶回 11 月 12 日那晚的紀錄。',
      },
    },
  },
};
