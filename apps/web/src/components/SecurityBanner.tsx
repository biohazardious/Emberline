import { type SshKeyMissingProject, UPGRADE_NOTES_URL } from '@emberline/protocol';
import { Fragment, useState } from 'react';
import { Link } from 'wouter';
import { isPlainHttpOnNetwork } from '../plainHttp';
import { bannerProjects, SSH_KEY_HREF } from '../sshKeys';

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
        You are using Emberline over plain HTTP on the network. Passwords and session cookies travel
        unencrypted; use a VPN or a TLS reverse proxy.{' '}
        <a href={SECURITY_URL} target="_blank" rel="noreferrer">
          Security notes
        </a>
      </span>
      <button className="btn btn-ghost btn-sm" onClick={onDismiss}>
        Dismiss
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
        <strong>Runner not secured.</strong> The runner&apos;s service does not run apart from the coding
        agents, so an agent could reach it, and Emberline starts no agent and runs no command in the runner.
        Restart the runner (<code>make up</code>, or <code>docker compose up -d</code>) and see why in its log
        (<code>docker compose logs runner</code>). Agents that were already running keep running: you can
        watch and stop them.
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
        <strong>
          Update the compose file: the <code>ops</code> service is missing.
        </strong>{' '}
        Emberline runs its own commands (git, merges, the Docker CLI) in it, and until it answers Emberline
        starts no agent and runs no command. Agents that were already running keep running: you can watch and
        stop them.{' '}
        <a href={UPGRADE_NOTES_URL} target="_blank" rel="noreferrer">
          Upgrade notes
        </a>
      </span>
    </div>
  );
}

/** Shown while core has not reached the runner for longer than a restart takes (`runnerProblem`). */
export function RunnerNotAnsweringBanner({ problem }: { problem: string | null | undefined }) {
  if (problem !== 'not_answering') return null;
  return (
    <div className="banner banner-warn" role="status">
      The runner has not answered for a while. See why with <code>docker compose logs runner</code>. A runner
      started as another user (<code>user:</code> in the compose file) stops at once, and its log says so:
      remove <code>user:</code> and start it again.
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
        <strong>Security update required: update the runner image.</strong> Until it is updated, Emberline
        starts no agent and runs no command in the runner (git, checks, merges, previews). From source, run{' '}
        <code>make up</code>; with the published images,{' '}
        <code>docker compose pull &amp;&amp; docker compose up -d</code>. Agents that were already running
        keep running: you can watch and stop them.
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
  return (
    <div className="banner banner-warn" role="status">
      <span>
        <strong>SSH key missing.</strong>{' '}
        {shown.map((p, i) => (
          <Fragment key={p.projectId}>
            {i > 0 && (i === shown.length - 1 && more === 0 ? ' and ' : ', ')}
            <Link href={`/projects/${p.projectId}/settings`}>{p.name}</Link>
          </Fragment>
        ))}
        {more > 0 && ` and ${more} more`}{' '}
        {one
          ? 'reaches its repository over ssh, but the key it uses does not exist, so Refresh and pushes fail.'
          : 'reach their repositories over ssh, but the keys they use do not exist, so Refresh and pushes fail.'}{' '}
        Create a key in <Link href={SSH_KEY_HREF}>Settings → Git accounts</Link>, or in{' '}
        {one ? "the project's" : "each project's"} settings.
      </span>
    </div>
  );
}
