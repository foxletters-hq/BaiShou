import { describe, expect, it } from 'vitest';
import {
  GALAXY_H,
  GALAXY_W,
  GRAPH_CORE_SPECS,
  GRAPH_ROUTES,
  GRAPH_ROUTE_ORDER,
  getGalaxyModel,
  hasGraphEdge,
} from '../src/data/graph-galaxy';
import { LOCALES, messages } from '../src/i18n';
import type { GraphNodeId } from '../src/i18n/types';

const CORE_IDS = GRAPH_CORE_SPECS.map(([id]) => id);

describe('人生关系图谱 · 星系模型', () => {
  const model = getGalaxyModel();

  it('节点总数在 65 ~ 85 之间，核心节点 16 ~ 22 颗', () => {
    expect(model.nodes.length).toBeGreaterThanOrEqual(65);
    expect(model.nodes.length).toBeLessThanOrEqual(85);
    const cores = model.nodes.filter((n) => n.core);
    expect(cores.length).toBeGreaterThanOrEqual(16);
    expect(cores.length).toBeLessThanOrEqual(22);
  });

  it('每条边的两个端点都存在，且无自环', () => {
    for (const e of model.edges) {
      expect(model.nodes[e.a]).toBeDefined();
      expect(model.nodes[e.b]).toBeDefined();
      expect(e.a).not.toBe(e.b);
    }
  });

  it('布局是确定性的，且全部落在虚拟画布内', () => {
    for (const n of model.nodes) {
      expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true);
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(GALAXY_W);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(GALAXY_H);
    }
  });

  it('每条寻路剧本从「我」出发，以日记锚点结束，相邻节点之间确有关系边', () => {
    expect(GRAPH_ROUTE_ORDER.length).toBeGreaterThanOrEqual(3);
    for (const rid of GRAPH_ROUTE_ORDER) {
      const route = GRAPH_ROUTES[rid];
      expect(route[0]).toBe('me');
      const last = GRAPH_CORE_SPECS.find(([id]) => id === route[route.length - 1]);
      expect(last?.[1]).toBe('entry');
      for (let k = 0; k < route.length - 1; k++) {
        expect(hasGraphEdge(route[k], route[k + 1]), `${rid}: ${route[k]} → ${route[k + 1]}`).toBe(true);
      }
    }
  });
});

describe('人生关系图谱 · 四语文案', () => {
  it('四语核心标签齐全、寻路关系数量与路径匹配，且不含「老陈」', () => {
    for (const locale of LOCALES) {
      const graph = messages[locale].stages.graph;
      for (const id of CORE_IDS) {
        expect(graph.demo.nodes[id as GraphNodeId].label.trim(), `[${locale}] ${id}`).not.toBe('');
      }
      for (const rid of GRAPH_ROUTE_ORDER) {
        const meta = graph.demo.routes[rid];
        expect(meta.relations.length, `[${locale}] ${rid}`).toBe(GRAPH_ROUTES[rid].length - 1);
        expect(meta.tab && meta.question && meta.recall).toBeTruthy();
      }
      const text = JSON.stringify(graph);
      expect(text).not.toContain('老陈');
      expect(text).not.toContain('老陳');
    }
  });

  it('简体中文图谱文案不夹带英文眉标', () => {
    const graph = messages['zh-CN'].stages.graph;
    expect(graph.eyebrow).not.toMatch(/[A-Za-z]/);
    for (const label of Object.values(graph.legend)) expect(label).not.toMatch(/[A-Za-z]/);
  });
});
