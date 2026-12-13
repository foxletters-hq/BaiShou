import type { DataflowStagesMessages } from '../types';
import { jaCompanion } from './ja-companion';
import { jaVector } from './ja-vector';
import { jaGraph } from './ja-graph';
import { jaSync } from './ja-sync';

export const jaStages: DataflowStagesMessages = {
  companion: jaCompanion,
  vector: jaVector,
  graph: jaGraph,
  sync: jaSync,
};
