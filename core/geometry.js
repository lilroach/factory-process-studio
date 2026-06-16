export function connectPortCenters(source, target) {
  return {
    start: { x: source.x, y: source.y },
    end: { x: target.x, y: target.y }
  };
}

export function arrowHeadPoints(source, target, length = 16, halfWidth = 7) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const distance = Math.hypot(dx, dy);
  if (!distance) return `${target.x},${target.y} ${target.x},${target.y} ${target.x},${target.y}`;
  const unitX = dx / distance;
  const unitY = dy / distance;
  const baseX = target.x - unitX * length;
  const baseY = target.y - unitY * length;
  const perpendicularX = -unitY * halfWidth;
  const perpendicularY = unitX * halfWidth;
  return [
    point(target.x, target.y),
    point(baseX + perpendicularX, baseY + perpendicularY),
    point(baseX - perpendicularX, baseY - perpendicularY)
  ].join(" ");
}

export function screenRectCenterToWorld(rect, worldRect, zoom) {
  return {
    x: round((rect.left + rect.width / 2 - worldRect.left) / zoom),
    y: round((rect.top + rect.height / 2 - worldRect.top) / zoom)
  };
}

function point(x, y) {
  return `${round(x)},${round(y)}`;
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}
