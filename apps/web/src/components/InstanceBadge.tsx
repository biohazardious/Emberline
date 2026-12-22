/** What this install is called (EMBERLINE_INSTANCE_NAME), so that two of them are not mixed up. */
export function InstanceBadge({ name }: { name: string | undefined }) {
  return name ? <span className="instance-badge">{name}</span> : null;
}
