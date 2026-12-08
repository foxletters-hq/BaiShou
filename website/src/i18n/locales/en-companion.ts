import type { CompanionStageMessages } from '../sections/companion';

export const enCompanion: CompanionStageMessages = {
  eyebrow: '01 · A companion that remembers',
  title: 'Remembers yesterday, writes down today',
  badge: 'Reads & writes memory',
  lead: 'No more introducing yourself every time. Just talk — your companion looks back through past entries to pick up the thread, then writes today neatly into local Markdown.',
  points: [
    {
      title: 'Looks back on its own',
      desc: 'When you mention how things are going, it searches related entries and past summaries, picking up threads you left months ago.',
    },
    {
      title: 'Just talk, it gets saved',
      desc: 'Too tired to type and format? A few lines of chat become a tidy, structured .md entry on your own disk.',
    },
    {
      title: 'Every read and write in plain sight',
      desc: 'Which entries it searched, what it wrote — open any tool call to check line by line. The files always stay yours.',
    },
  ],
  demo: {
    windowTitle: 'Chat with Latte',
    windowStatus: 'Memory tools enabled',
    tabsLabel: 'Choose a demo scenario',
    chatLabel: 'Latte companion chat demo',
    latteName: 'Latte',
    expand: 'Expand',
    collapse: 'Collapse',
    scenarios: [
      {
        tab: 'Picks up threads from months ago',
        user: 'Started cycling again lately. Rode a long loop along the river tonight — a bit chilly, but it felt great.',
        typing: 'Latte is looking through past entries…',
        tools: [
          {
            kind: 'search',
            title: 'Searched past memories',
            summary: '2 related entries',
            queryLabel: 'Query',
            queries: ['cycling', 'night ride · knee'],
            hits: [
              { file: '2026-09-12.md', date: 'Sep 12', excerpt: 'Getting cooler. Want to pick night rides back up, but work keeps running late.' },
              { file: '2026-10-23.md', date: 'Oct 23', excerpt: 'Knee feels much better. Tried 10 km this weekend, no pain.' },
            ],
          },
          {
            kind: 'write',
            title: "Wrote to today's journal",
            summary: '2026-11-30.md',
            file: '2026-11-30.md',
            appendLabel: '+4 lines',
            startLine: 9,
            lines: [
              '## 21:15 · Night rides are back',
              '- Event: a long loop along the river',
              '- Mood: chilly air, light heart',
              '- Related: #night-ride [[2026-10-23]]',
            ],
          },
        ],
        reply:
          'In September you said you wanted night rides back, at the end of October your knee was just good enough for 10 km, and now you\'re doing a whole loop along the river. I\'m so happy for you! Tonight is saved too, so whenever you want to look back on this slow comeback, it\'s right there. Wear an extra layer after riding, okay?',
      },
      {
        tab: 'Vent, and it journals',
        user: 'Finally got the sync module working after two weeks stuck on it. I can finally breathe — just a bit wiped out.',
        typing: 'Latte is looking through past entries…',
        tools: [
          {
            kind: 'search',
            title: 'Searched past memories',
            summary: '2 related entries',
            queryLabel: 'Query',
            queries: ['sync module', 'stuck · late night'],
            hits: [
              { file: '2026-11-16.md', date: 'Nov 16', excerpt: 'Stuck on sync conflicts again. 1 a.m. and still no idea — sleeping on it.' },
              { file: '2026-11-23.md', date: 'Nov 23', excerpt: 'Tried a new angle: split conflict merging into three steps. Might actually work.' },
            ],
          },
          {
            kind: 'write',
            title: "Wrote to today's journal",
            summary: '2026-11-30.md',
            file: '2026-11-30.md',
            appendLabel: '+4 lines',
            startLine: 14,
            lines: [
              '## 22:40 · Module works',
              '- Event: sync module finally running after two weeks',
              '- Mood: relieved, a little tired',
              '- Related: #indie-dev [[2026-11-23]]',
            ],
          },
        ],
        reply:
          'Two weeks ago you were up until 1 a.m. over sync conflicts, and when you split the merge into three steps last week I had a feeling you were close — and today it works! I\'ve saved this sense of relief in today\'s entry. Grab some water and rest a little.',
      },
      {
        tab: 'Weekend review',
        user: 'Can you help me look back on this week? It went by in a blink.',
        typing: "Latte is reading this week's entries…",
        tools: [
          {
            kind: 'search',
            title: 'Searched past memories',
            summary: '3 entries this week',
            queryLabel: 'Range',
            queries: ['Nov 23 — Nov 29'],
            hits: [
              { file: '2026-11-23.md', date: 'Mon', excerpt: 'Tried a new angle: split conflict merging into three steps. Might actually work.' },
              { file: '2026-11-26.md', date: 'Thu', excerpt: 'Long call with Mom tonight. We agreed I\'d come home for dinner next weekend.' },
              { file: '2026-11-28.md', date: 'Sat', excerpt: 'Sat in a café for the afternoon. Today\'s Guatemala pour-over was lovely.' },
            ],
          },
          {
            kind: 'write',
            title: 'Wrote a weekly review',
            summary: '2026-W48.md',
            file: '2026-W48.md',
            appendLabel: 'New · 5 lines',
            startLine: 1,
            lines: [
              '## Week 48 · Review',
              '- Highlight: cracked a new approach to sync merging',
              '- Family: dinner at home with Mom next weekend',
              '- Small joy: Saturday\'s Guatemala pour-over',
              '- Mood: from anxious back to steady #weekly',
            ],
          },
        ],
        reply:
          'It was a fuller week than it felt: on Monday you found a new angle and split the sync merge into three steps; on Thursday you and Mom planned dinner at home next weekend; on Saturday you treated yourself to a Guatemala pour-over. Overall, a week of going from anxious back to steady. I\'ve written it up as your weekly review — keep next weekend free for family!',
      },
    ],
  },
};
