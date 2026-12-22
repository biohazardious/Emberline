export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const GAP = 6;
const MARGIN = 8;

/**
 * Where a menu goes so that all of it can be reached: in line with its button, moved sideways when it
 * would leave `area`, above the button when there is more room there, and no taller than that room.
 */
export function menuPlace(
  button: Edges,
  menu: { width: number; height: number },
  area: Edges,
  align: 'left' | 'right',
): { left: number; top: number; maxHeight: number } {
  const wanted = align === 'left' ? button.left : button.right - menu.width;
  const left = Math.max(area.left + MARGIN, Math.min(wanted, area.right - MARGIN - menu.width));
  const below = area.bottom - MARGIN - (button.bottom + GAP);
  const above = button.top - GAP - (area.top + MARGIN);
  if (menu.height <= below || below >= above) return { left, top: button.bottom + GAP, maxHeight: below };
  return { left, top: button.top - GAP - Math.min(menu.height, above), maxHeight: above };
}
