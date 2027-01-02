import { type SshKeyMissingProject, UPGRADE_NOTES_URL } from '@emberline/protocol';
import { Fragment, useState } from 'react';
import { Link } from 'wouter';
import { api, errorMessage } from '../api';
import { isPlainHttpOnNetwork } from '../plainHttp';
import { bannerProjects, SSH_KEY_HREF } from '../sshKeys';
import { queryClient } from '../queryClient';
import { toastError } from '../toast';
import { t, tx } from '../i18n';

const DISMISSED_KEY = 'emberline.plainHttpBannerDismissed';
const SECURITY_URL = 'https://github.com/biohazardious/Emberline#security';

function dismissedBefore(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether to warn about plain HTTP from another machine; dismissed once per browser. */
export function usePlainHttpWarning(): { shown: boolean; dismiss: () => void } {
  const [dismissed, setDismissed] = useState(dismissedBefore);
  return {
    shown: !dismissed && isPlainHttpOnNetwork(location.protocol, location.hostname),
    dismiss: () => {
      setDismissed(true);
      try {
        localStorage.setItem(DISMISSED_KEY, '1');
      } catch {
        // ignore storage errors
      }
    },
  };
}

/** Warns once per browser when Emberline is used over plain HTTP from another machine. */
export function SecurityBanner({ floating = false }: { floating?: boolean }) {
  const { shown, dismiss } = usePlainHttpWarning();
  if (!shown) return null;
  return <PlainHttpBanner floating={floating} onDismiss={dismiss} />;
}

export function PlainHttpBanner({
  floating = false,
  onDismiss,
}: {
  floating?: boolean;
  onDismiss: () => void;
}) {
  return (
    <div
      className={`banner banner-warn security-banner${floating ? ' security-banner-floating' : ''}`}
      role="status"
    >
      <span>
        {tx(
          'You are using Emberline over plain HTTP on the network. Passwords and session cookies travel unencrypted; use a VPN or a TLS reverse proxy. <a>Security notes</a>',
          { a: <a href={SECURITY_URL} target="_blank" rel="noreferrer" /> },
        )}
      </span>
      <button className="btn btn-ghost btn-sm" onClick={onDismiss}>
        {t('Dismiss')}
      </button>
    </div>
  );
}

/**
 * Shown while the runner is current but does not say it is secured (`runnerNotSecured`): its service
 * does not run apart from the coding agents. Core then starts nothing in it.
 */
export function RunnerNotSecuredBanner({ notSecured }: { notSecured: boolean | undefined }) {
  if (!notSecured) return null;
  return (
    <div className="banner banner-error security-banner" role="alert">
      <span>
        {tx(
          "<strong>Runner not secured.</strong> The runner's service does not run apart from the coding agents, so an agent could reach it, and Emberline starts no agent and runs no command in the runner. Restart the runner (<code>make up</code>, or <code>docker compose up -d</code>) and see why in its log (<code>docker compose logs runner</code>). Agents that were already running keep running: you can watch and stop them.",
          { strong: <strong />, code: <code /> },
        )}
      </span>
    </div>
  );
}

/**
 * Shown while the compose file has no `ops` service (`opsMissing`), or it does not answer: core runs
 * its own commands there, and starts nothing anywhere until it answers.
 */
export function OpsMissingBanner({ missing }: { missing: boolean | undefined }) {
  if (!missing) return null;
  return (
    <div className="banner banner-error security-banner" role="alert">
      <span>
        {tx(
          '<strong>Update the compose file: the <code>ops</code> service is missing.</strong> Emberline runs its own commands (git, merges, the Docker CLI) in it, and until it answers Emberline starts no agent and runs no command. Agents that were already running keep running: you can watch and stop them. <a>Upgrade notes</a>',
          {
            strong: <strong />,
            code: <code />,
            a: <a href={UPGRADE_NOTES_URL} target="_blank" rel="noreferrer" />,
          },
        )}
      </span>
    </div>
  );
}

/**
 * Shown while the runner cannot keep agents inside their project (`runnerCannotConfine`): the kernel
 * of its host has no Landlock. Nothing starts until the person agrees (`runnerUnseparated`).
 */
export function RunnerCannotConfineBanner({ agreed }: { agreed: boolean }) {
  const [busy, setBusy] = useState(false);
  const agree = async (to: boolean) => {
    setBusy(true);
    try {
      await api('/api/system/unseparated', 'PUT', { agreed: to });
      await queryClient.invalidateQueries({ queryKey: ['api', '/api/system'] });
    } catch (e) {
      toastError(errorMessage(e));
    }
    setBusy(false);
  };
  return (
    <div
      className={`banner ${agreed ? 'banner-warn' : 'banner-error security-banner'}`}
      role={agreed ? 'status' : 'alert'}
    >
      <span>
        {agreed
          ? tx(
              '<strong>Agents are not kept inside their own project.</strong> Nothing keeps an agent from the files of other projects on this server. You allowed it.',
              { strong: <strong /> },
            )
          : tx(
              "<strong>Agents wait for your OK.</strong> This machine's Linux kernel has no Landlock, or one that is too old, so nothing would keep an agent from the files of other projects. Landlock comes with Linux 6.2 and newer; it may have to be turned on with the <code>lsm=</code> kernel option. Allow agents without it only if every project here may see the others.",
              { strong: <strong />, code: <code /> },
            )}
      </span>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void agree(!agreed)}>
        {agreed ? t('Stop allowing it') : t('Allow agents all the same')}
      </button>
    </div>
  );
}

/** Shown while core has not reached the runner for longer than a restart takes (`runnerProblem`). */
export function RunnerNotAnsweringBanner({ problem }: { problem: string | null | undefined }) {
  if (problem !== 'not_answering') return null;
  return (
    <div className="banner banner-warn" role="status">
      {tx(
        'The runner has not answered for a while. See why with <code>docker compose logs runner</code>. A runner started as another user (<code>user:</code> in the compose file) stops at once, and its log says so: remove <code>user:</code> and start it again.',
        { code: <code /> },
      )}
    </div>
  );
}

/**
 * Shown while the runner image is older than core (`runnerOutdated`): core then starts no agent and
 * runs no command in the runner (fail closed) until the runner is updated.
 */
export function RunnerSecurityUpdateBanner({ outdated }: { outdated: boolean | undefined }) {
  if (!outdated) return null;
  return (
    <div className="banner banner-error security-banner" role="alert">
      <span>
        {tx(
          '<strong>Security update required: update the runner image.</strong> Until it is updated, Emberline starts no agent and runs no command in the runner (git, checks, merges, previews). From source, run <code>make up</code>; with the published images, <code>docker compose pull && docker compose up -d</code>. Agents that were already running keep running: you can watch and stop them.',
          { strong: <strong />, code: <code /> },
        )}
      </span>
    </div>
  );
}

/**
 * Shown while projects reach their repository over ssh with a key that does not exist
 * (`sshKeyMissing`; e.g. after the update from the runner's own ~/.ssh): their Refresh and pushes
 * fail until a key is made.
 */
export function SshKeyMissingBanner({ projects }: { projects: SshKeyMissingProject[] | undefined }) {
  if (!projects || projects.length === 0) return null;
  const { shown, more } = bannerProjects(projects);
  const one = projects.length === 1;
  const names = (
    <>
      {shown.map((p, i) => (
        <Fragment key={p.projectId}>
          {i > 0 && (i === shown.length - 1 && more === 0 ? t(' and ') : ', ')}
          <Link href={`/projects/${p.projectId}/settings`}>{p.name}</Link>
        </Fragment>
      ))}
      {more > 0 && t(' and {more} more', { more })}
    </>
  );
  return (
    <div className="banner banner-warn" role="status">
      <span>
        {one
          ? tx(
              "<strong>SSH key missing.</strong> {names} reaches its repository over ssh, but the key it uses does not exist, so Refresh and pushes fail. Create a key in <link>Settings → Git accounts</link>, or in the project's settings.",
              { strong: <strong />, names, link: <Link href={SSH_KEY_HREF} /> },
            )
          : tx(
              "<strong>SSH key missing.</strong> {names} reach their repositories over ssh, but the keys they use do not exist, so Refresh and pushes fail. Create a key in <link>Settings → Git accounts</link>, or in each project's settings.",
              { strong: <strong />, names, link: <Link href={SSH_KEY_HREF} /> },
            )}
      </span>
    </div>
  );
}
