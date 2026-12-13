import type { GraphStageMessages } from '../sections/graph';

export const enGraph: GraphStageMessages = {
  eyebrow: '03 · Life Relationship Graph',
  title: 'Life Relationship Graph · See how people and moments connect',
  badge: 'Built-in graph database',
  lead: 'Your companion quietly extracts people, events, places, preferences and moods from your daily journals and chats, weaving them into a relationship galaxy that is yours alone. When you ask a question, it walks the edges hop by hop and threads scattered days back into one story.',
  points: [
    {
      title: 'Extracted automatically, ranked clearly',
      desc: 'People and companions, key events, places, lasting preferences, emotional traces and journal anchors are weighted by frequency and connection strength.',
    },
    {
      title: 'Multi-hop pathfinding for hidden links',
      desc: 'Trace "person → event → place or preference → original journal" step by step to answer what keywords alone can never find.',
    },
    {
      title: 'A partner to vector search',
      desc: 'Vectors find passages that feel alike; the graph traces exactly who and what is connected. Together they make recall whole.',
    },
  ],
  legend: {
    person: 'People & companions',
    event: 'Key events',
    place: 'Places',
    preference: 'Preferences',
    emotion: 'Emotions',
    entry: 'Journal anchors',
  },
  demo: {
    windowTitle: 'Life Relationship Graph · Local graph database',
    status: '{nodes} nodes · {edges} edges',
    hint: 'Hover to explore · Drag nodes · Click a core node to trace',
    routeTag: 'Multi-hop recall',
    hops: '{n} hops',
    canvasLabel:
      'Life relationship graph: a colorful galaxy centered on "Me", linking people, events, places, preferences, emotions and journal anchors, with a demo of hop-by-hop pathfinding that recalls the related journal entry.',
    nodes: {
      me: { label: 'Me' },
      latte: { label: 'Latte' },
      mom: { label: 'Mom' },
      dad: { label: 'Dad' },
      sister: { label: 'Sister' },
      dinner: { label: 'Family dinner' },
      sunrise: { label: 'First-snow sunrise' },
      release: { label: 'BaiShou 1.0 launch' },
      zhengzhou: { label: 'Zhengzhou' },
      pier: { label: 'Seaside pier' },
      cafe: { label: 'Corner café' },
      coffee: { label: 'Guatemala pour-over' },
      ride: { label: 'Night rides' },
      huilatang: { label: 'Hulatang soup' },
      steady: { label: 'Grounded' },
      happy: { label: 'Happy' },
      entryFamily: { label: '2026-10-23.md' },
      entrySunrise: { label: '2026-11-18.md' },
      entryRelease: { label: '2026-11-26.md' },
      entryRide: { label: '2026-11-12.md' },
    },
    routes: {
      family: {
        tab: 'Dinner with my sister',
        question: 'What did my sister and I talk about at our last dinner?',
        relations: ['family', 'joined', 'served', 'logged in'],
        recall: 'From "Sister" to that weekend family dinner, then along the bowl of hulatang on the table, back to the catch-up you wrote down on October 23.',
      },
      sunrise: {
        tab: 'Sunrise on the first snow',
        question: 'Where did we watch the sunrise on the morning of the first snow?',
        relations: ['always with', 'waited for', 'happened at', 'filed in'],
        recall: 'Latte kept you company that snowy dawn; the place points to the seaside pier, and the original words live in your November 18 entry.',
      },
      release: {
        tab: 'Launch-night celebration',
        question: 'Where did I celebrate the night BaiShou 1.0 launched?',
        relations: ['crafted', 'went to', 'ordered', 'wrote in'],
        recall: 'The launch links to that corner café; your usual Guatemala pour-over becomes the clue that leads back to the retrospective from November 26.',
      },
      ride: {
        tab: 'Calm after night rides',
        question: 'When did I last feel truly grounded?',
        relations: ['every week', 'through', 'brings', 'logged in'],
        recall: 'Night rides through the streets of Zhengzhou, and the word "grounded" that keeps returning in your journal, lead you back to the night of November 12.',
      },
    },
  },
};
