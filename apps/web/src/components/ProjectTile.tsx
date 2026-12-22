import './sidebar/sidebar.css';

/** A project's first letter, where a list needs something to hold on to. */
export function ProjectTile({ name }: { name: string }) {
  return (
    <span className="project-tile" aria-hidden="true">
      {[...name.trim()][0]?.toLocaleUpperCase()}
    </span>
  );
}
