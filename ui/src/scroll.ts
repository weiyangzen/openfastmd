const PAGE_HEIGHT_FACTOR = 0.92;
const OVERSHOOT_DISTANCE_LIMIT = 34;
const DOM_DELTA_PIXEL = 0;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

export interface PagedScrollPlan {
  target: number;
  overshootTarget: number;
}

export function resolvePagedScrollTargets(
  start: number,
  viewportHeight: number,
  maxScrollTop: number,
  pages: number,
): PagedScrollPlan | null {
  const target = Math.min(
    maxScrollTop,
    Math.max(0, start + viewportHeight * PAGE_HEIGHT_FACTOR * pages),
  );
  const distance = target - start;
  if (Math.abs(distance) < 1) {
    return null;
  }

  const overshootMagnitude = Math.min(
    OVERSHOOT_DISTANCE_LIMIT,
    Math.abs(distance) * 0.06,
  );
  let overshootTarget = Math.min(
    maxScrollTop,
    Math.max(0, target + Math.sign(distance) * overshootMagnitude),
  );

  if (
    Math.abs(overshootTarget - target) < 2 ||
    target <= 0 ||
    target >= maxScrollTop
  ) {
    overshootTarget = target;
  }

  return { target, overshootTarget };
}

export function normalizeWheelScrollDelta(
  deltaY: number,
  deltaMode: number,
  viewportHeight: number,
): number {
  if (!Number.isFinite(deltaY) || Math.abs(deltaY) < 0.01) {
    return 0;
  }

  switch (deltaMode) {
    case DOM_DELTA_LINE:
      return deltaY * 10;
    case DOM_DELTA_PAGE:
      return deltaY * Math.max(viewportHeight, 1);
    case DOM_DELTA_PIXEL:
    default:
      return deltaY;
  }
}
