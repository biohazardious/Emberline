import type { Project } from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { ProjectDeleteConfirm } from '../ProjectDeleteConfirm';
import { t } from '../../i18n';

export function ProjectDangerSection({ project }: { project: Project }) {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const [confirming, setConfirming] = useState(false);

  return (
    <section
      className="project-settings-section project-settings-section-danger"
      aria-labelledby="project-danger-title"
    >
      <div className="project-settings-section-head">
        <h2 id="project-danger-title" className="project-settings-section-title">
          {t('Danger zone')}
        </h2>
        {!confirming && (
          <button type="button" className="btn btn-sm danger" onClick={() => setConfirming(true)}>
            {t('Remove project')}
          </button>
        )}
      </div>
      {confirming && (
        <ProjectDeleteConfirm
          project={project}
          onCancel={() => setConfirming(false)}
          onDeleted={async () => {
            await queryClient.invalidateQueries({ queryKey: ['api', '/api/projects'] });
            navigate('/projects');
          }}
        />
      )}
    </section>
  );
}
