import { projectHue } from '../projectHue';
import './sidebar/sidebar.css';

/** A project's first letter on its colour, where a list needs something to hold on to. */
export function ProjectTile({ id, name }: { id: string; name: string }) {
  return (
    <span className="project-tile" data-hue={projectHue(id)} aria-hidden="true">
      {[...name.trim()][0]?.toLocaleUpperCase()}
    </span>
  );
}
