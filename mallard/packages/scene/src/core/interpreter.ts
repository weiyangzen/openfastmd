import { geometry, SceneFault, padBox } from './metrics.ts';
import { kinds, validateScene } from './validate.ts';
import type { VectorWriter } from './writer.ts';
import type {
  Box,
  ComponentRegistry,
  Item,
  Kind,
  Path,
  Pick,
  RenderTarget,
  SceneError,
  SceneIR,
  SceneScope,
} from './types.ts';

export const layers = Object.freeze([
  'background',
  'regions',
  'grid/axes',
  'routes',
  'surfaces',
  'content',
  'annotations',
  'focus',
  'hits',
] as const);
const sealed = new WeakSet<object>();
export function createComponentRegistry<C>(
  entries: ComponentRegistry<C> | readonly (readonly [Kind, (ctx: C, item: Item) => void])[],
): ComponentRegistry<C> {
  const reg = Object.create(null);
  const pairs = Array.isArray(entries)
    ? entries
    : Reflect.ownKeys(entries).map((k) => [k, Object.getOwnPropertyDescriptor(entries, k)?.value]);
  for (const [k, painter] of pairs) {
    geometry(
      kinds.includes(k) && !Object.hasOwn(reg, k) && typeof painter === 'function',
      'Invalid or duplicate registration',
    );
    reg[k] = painter;
  }
  geometry(Object.keys(reg).length === kinds.length, 'Incomplete component registry');
  sealed.add(reg);
  return Object.freeze(reg);
}
function dispatch<C, K extends Kind>(r: ComponentRegistry<C>, ctx: C, p: Item<K>) {
  r[p.kind as K](ctx, p);
}
export type HitArea = { bounds: Box; pick: Pick; id: string; index: number; path?: Path };
export function resolveHit(hits: readonly HitArea[], x: number, y: number) {
  let winner: HitArea | undefined,
    area = Infinity;
  for (const hit of hits) {
    const [l, t, w, h] = hit.bounds;
    if (
      x >= l &&
      x <= l + w &&
      y >= t &&
      y <= t + h &&
      (w * h < area || (w * h === area && hit.index > (winner?.index ?? -1)))
    ) {
      area = w * h;
      winner = hit;
    }
  }
  return winner?.pick;
}
export type VectorContext = { writer: VectorWriter; focus?: readonly [string, string] };
export class SceneInterpreter<C extends VectorContext> {
  private registry: ComponentRegistry<C>;
  constructor(registry: ComponentRegistry<C>) {
    geometry(sealed.has(registry), 'Unsealed registry');
    this.registry = registry;
  }
  interpret(
    scene: SceneIR,
    scope: SceneScope,
    target: RenderTarget,
    painters: ComponentRegistry<C>,
    ctx: C,
  ): { ok: true; value: string; hits: readonly HitArea[] } | { ok: false; error: SceneError } {
    let itemId: string | undefined;
    try {
      geometry(painters === this.registry, 'Registry changed');
      validateScene(scene);
      const buckets = layers.map(() => [] as number[]);
      scene.items.forEach((it, i) => buckets[layers.indexOf(it.layer)].push(i));
      const hits: HitArea[] = [],
        w = ctx.writer;
      w.begin(scene, scope);
      for (const bucket of buckets)
        for (const index of bucket) {
          const it = scene.items[index];
          itemId = it.id;
          w.item(index);
          dispatch(painters, ctx, it);
          if (target.mode === 'live') {
            if (it.hit)
              hits.push({
                bounds: it.bounds,
                pick: it.hit,
                id: it.id,
                index: hits.length,
                ...(it.kind === 'connector' ? { path: it.data.path } : {}),
              });
            if (it.kind === 'matrixGrid')
              for (const c of it.data.cells)
                if (c.hit)
                  hits.push({
                    bounds: c.box,
                    pick: c.hit,
                    id: it.id + ':' + c.ref.rowId + ':' + c.ref.colId,
                    index: hits.length,
                  });
          }
        }
      if (target.mode === 'live') {
        const selected = new Set(target.selected),
          seen = new Set<string>();
        for (const h of hits) {
          const p = h.pick;
          if (
            ![h.id, p.nodeId, p.edgeId, p.cellRef && p.cellRef.rowId + ':' + p.cellRef.colId].some(
              (k) => k && selected.has(k),
            ) ||
            seen.has(h.id)
          )
            continue;
          seen.add(h.id);
          const [a, b] = ctx.focus ?? ['#ffffff', '#000000'];
          for (const [ink, width] of [
            [a, 3],
            [b, 1],
          ] as const) {
            if (h.path) w.path(h.path, { stroke: ink, width });
            else
              w.rect(padBox(h.bounds, -Math.min(1.5, h.bounds[2] / 4, h.bounds[3] / 4)), {
                stroke: ink,
                width,
              });
          }
        }
        hits.sort((a, b) => a.pick.tab - b.pick.tab || a.index - b.index);
        hits.forEach((h, i) => w.hit(h.bounds, h.pick, i, h.path));
      }
      return { ok: true, value: w.finish(), hits };
    } catch (e) {
      return {
        ok: false,
        error: {
          code: e instanceof SceneFault ? e.code : 'E_SCENE_PAINT',
          itemId,
          message: e instanceof Error ? e.message : 'Paint failed',
        },
      };
    }
  }
}
