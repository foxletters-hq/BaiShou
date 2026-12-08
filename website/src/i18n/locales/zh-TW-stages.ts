import type { DataflowStagesMessages } from '../types';
import { zhTWCompanion } from './zh-TW-companion';
import { zhTWVector } from './zh-TW-vector';
import { zhTWGraph } from './zh-TW-graph';
import { zhTWSync } from './zh-TW-sync';

export const zhTWStages: DataflowStagesMessages = {
  companion: zhTWCompanion,
  vector: zhTWVector,
  graph: zhTWGraph,
  sync: zhTWSync,
};
