import type { DataflowStagesMessages } from '../types';
import { zhCNCompanion } from './zh-CN-companion';
import { zhCNVector } from './zh-CN-vector';
import { zhCNGraph } from './zh-CN-graph';
import { zhCNSync } from './zh-CN-sync';

export const zhCNStages: DataflowStagesMessages = {
  companion: zhCNCompanion,
  vector: zhCNVector,
  graph: zhCNGraph,
  sync: zhCNSync,
};
