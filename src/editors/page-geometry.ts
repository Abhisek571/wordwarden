/**
 * The zoom a page sets on its `<html>`. Everything added to the page is drawn that much larger, while the positions the
 * browser reports already include it, so what is placed by those positions has to be zoomed back.
 */
export function pageZoom(): number {
  // Older browsers do not report it; they are treated as not zoomed.
  return (document.documentElement as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
}

function intersection(left: DOMRect, right: DOMRect): DOMRect {
  const x = Math.max(left.left, right.left);
  const y = Math.max(left.top, right.top);
  return new DOMRect(
    x, y,
    Math.max(0, Math.min(left.right, right.right) - x),
    Math.max(0, Math.min(left.bottom, right.bottom) - y),
  );
}

/**
 * The part of a field that the boxes around it let through: a box that hides or scrolls what does not fit cuts the
 * field off at its edges. An empty box when none of it shows.
 */
export function visibleArea(field: Element): DOMRect {
  let area = field.getBoundingClientRect();
  let { position } = getComputedStyle(field);
  for (let box = field.parentElement; box !== null && box !== document.body && position !== 'fixed'; box = box.parentElement) {
    const style = getComputedStyle(box);
    // An absolutely positioned field is not cut off by boxes it is not positioned in.
    if (position === 'absolute' && style.position === 'static' && style.transform === 'none') continue;
    if (/auto|clip|hidden|scroll/u.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) area = intersection(area, box.getBoundingClientRect());
    position = style.position;
  }
  return area;
}
