import type { DataflowStagesMessages } from '../types';
import { enCompanion } from './en-companion';
import { enVector } from './en-vector';
import { enGraph } from './en-graph';
import { enSync } from './en-sync';

export const enStages: DataflowStagesMessages = {
  companion: enCompanion,
  vector: enVector,
  graph: enGraph,
  sync: enSync,
};
