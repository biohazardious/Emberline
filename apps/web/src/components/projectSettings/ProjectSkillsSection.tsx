import type { Project, ProjectSkills } from '@emberline/protocol';
import { Link } from 'wouter';
import { errorMessage } from '../../api';
import { useApi } from '../../hooks/useApi';
import { tx } from '../../i18n';
import { SkillList } from '../skills/SkillList';

/** The skills every agent in this project can open, and which ones its group adds. */
export function ProjectSkillsSection({ project }: { project: Project }) {
  const url = `/api/projects/${project.id}/skills`;
  const { data, error, setData } = useApi<ProjectSkills>(url, 30_000);
  if (!data)
    return error === undefined ? null : (
      <p className="banner banner-error" role="alert">
        {errorMessage(error)}
      </p>
    );
  const { group } = data;
  return (
    <SkillList<ProjectSkills>
      inSettings
      url={url}
      skills={data.skills}
      draftKey={(id) => `project/${project.id}/agents/skill/${id}`}
      onChanged={setData}
    >
      {group && group.skills.length > 0 && (
        <p className="muted small">
          {tx('Also from the group <link>{group}</link>: {names}', {
            group: group.name,
            names: group.skills.join(', '),
            link: <Link href={`/groups/${group.id}`} />,
          })}
        </p>
      )}
    </SkillList>
  );
}
