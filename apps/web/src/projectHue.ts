import type { Project } from '@emberline/protocol';

/** How many colours there are for projects; `styles/base.css` has them as `[data-hue]`. */
export const PROJECT_HUES = 10;

const wish = (id: string): number => {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return sum % PROJECT_HUES;
};

/**
 * A colour for each project: the one its id asks for, or the next that is free. Older projects choose
 * first, so a new one changes nobody's colour. From the eleventh on, colours repeat.
 */
export function assignHues(projects: readonly Pick<Project, 'id' | 'createdAt'>[]): Map<string, number> {
  const hues = new Map<string, number>();
  const taken = new Set<number>();
  const byAge = [...projects].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
  );
  for (const { id } of byAge) {
    if (taken.size === PROJECT_HUES) taken.clear();
    let hue = wish(id);
    while (taken.has(hue)) hue = (hue + 1) % PROJECT_HUES;
    taken.add(hue);
    hues.set(id, hue);
  }
  return hues;
}

let known: { projects: readonly Project[]; hues: Map<string, number> } = { projects: [], hues: new Map() };

/** Tells every page the projects there are, as `setPersonas` does for the personas. */
export function setProjectHues(projects: readonly Project[]): void {
  if (known.projects !== projects) known = { projects, hues: assignHues(projects) };
}

export const projectHue = (id: string): number => known.hues.get(id) ?? wish(id);
