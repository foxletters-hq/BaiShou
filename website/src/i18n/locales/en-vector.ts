import type { VectorStageMessages } from '../sections/vector';

export const enVector: VectorStageMessages = {
  eyebrow: '02 · Semantic Vector Database',
  title: 'Forget the Words, Still Find the Day',
  badge: 'On-Device Semantic Search',
  lead: 'The built-in local vector database splits every journal entry into small meaning chunks. Even if all you remember is a blurry scene, just ask in plain words and your companion finds the closest passages in semantic space.',
  steps: [
    {
      title: '01 · Chunk',
      desc: 'Local .md journals are split by paragraph into context chunks, each keeping its source line anchor.',
    },
    {
      title: '02 · Embed',
      desc: 'Every chunk becomes a multi-dimensional semantic coordinate stored in the local vector store. Nothing is uploaded.',
    },
    {
      title: '03 · Recall',
      desc: 'Ask casually, and cosine similarity lights up the most relevant chunks, one tap from the original entry.',
    },
  ],
  stage: {
    windowTitle: 'Semantic Space · Local Vector Store',
    status: '32 chunks · searching locally',
    queriesAria: 'Semantic questions',
    spaceAria:
      'Semantic space illustration: journal chunks cluster by theme while your companion searches and lights up the closest ones',
    foxLabel: 'Your companion is searching semantic space',
    legendAria: 'Theme clusters',
    hitsLabel: 'Closest chunks',
    scoreLabel: 'Similarity',
    sourceLabel: 'Source chunk',
  },
  queries: [
    'What did we say watching the sunset by the sea?',
    'When did I last feel truly at ease?',
    'What did we talk about at the last family dinner?',
  ],
  clusters: {
    sea: 'Seaside trips',
    weather: 'Weather',
    coffee: 'Coffee',
    mood: 'Calm moments',
    family: 'Family',
    work: 'Work',
  },
  blocks: {
    pier: 'Pier walk',
    breeze: 'Dusk breeze',
    beachPhoto: 'Beach photo',
    sunset: 'Sunset glow',
    firstSnow: 'First snow',
    pourOver: 'Sunday pour-over',
    latteArt: 'Latte art',
    rainDiary: 'Rainy-night diary',
    nightRide: 'Night ride',
    familyDinner: 'Family dinner',
    momSoup: "Mom's soup",
    dadFishing: "Dad's big catch",
    videoCall: 'Bedtime call',
    moduleDone: 'Module works',
    weeklyNote: 'Weekly review',
    release: 'Release day',
  },
  excerpts: {
    pier: [
      'We strolled along the seaside pier at dusk as the sunset turned the whole sea orange.',
      'We promised to come back every summer to watch a sunset like this again.',
    ],
    breeze: [
      'The sea breeze tangled our hair while we shared a soda on the edge of the pier.',
      'For a moment I thought about nothing at all. Life felt slow, and good.',
    ],
    beachPhoto: [
      'Imported yesterday’s beach photos and picked my three favorites.',
      'In the backlit one, our two shadows stretch out so long.',
    ],
    sunset: [
      'The sky cleared up in the afternoon, layer upon layer of glowing clouds.',
      'We decided on a whim to skip going home and took the bus to the sea.',
    ],
    rainDiary: [
      'It rained all night, so I curled up under the desk lamp and slowly wrote out the week.',
      'Hugging a hot-water bottle, I felt more at peace than ever.',
    ],
    videoCall: [
      'Video-called Mom for twenty minutes before bed. She kept reminding me to eat on time.',
      'After we hung up, the room somehow felt a little warmer.',
    ],
    pourOver: [
      'Took my time brewing a Guatemalan pour-over on Sunday morning.',
      'It was quiet outside, and with the first sip my whole body relaxed.',
    ],
    nightRide: [
      'After wrapping up, I biked a loop around the lake and the night air cleared my head.',
      'A hot shower at home, and I slept wonderfully that night.',
    ],
    familyDinner: [
      'Went home for dinner on the weekend. The table was full of my favorite dishes.',
      'Dad talked about his new fishing buddy, and Mom teased that he is more punctual than at work.',
      'We all agreed to take a trip to the countryside next month.',
    ],
    momSoup: [
      'Mom got up early to make hot and sour soup, saying store-bought never smells as good.',
      'I had two bowls in a row while she told me to slow down.',
    ],
    dadFishing: [
      'Dad bragged on the phone about catching a huge carp and sent a bunch of photos.',
      'We agreed I would come home for the holiday so he could cook it himself.',
    ],
  },
};
