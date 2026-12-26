import { ArrowLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { HELP, type HelpLink, type HelpSection, helpText } from '../components/help/content';
import {
  HELP_GROUPS,
  HELP_TOPICS,
  helpPath,
  type HelpTopic,
  type HelpTopicId,
  searchHelp,
} from '../components/help/topics';
import { ico } from '../components/SectionState';
import { PageHeader } from '../components/ui/PageHeader';
import { SETTINGS_NARROW, useMediaQuery } from '../hooks/mediaQuery';
import { overlayState, useOverlayParam } from '../hooks/navigation';
import { useScrollTurns } from '../hooks/scrollTurns';
import { projectPath } from '../projectPaths';
import '../components/settings/settings-page.css';
import '../components/help/help.css';
import { t } from '../i18n';

/** So that Back returns from a topic to the list of them. */
const OPENED = overlayState('topic');

function TopicLinks({
  topics,
  active,
  onPick,
}: {
  topics: readonly HelpTopic[];
  active: HelpTopicId;
  onPick?: () => void;
}) {
  return (
    <ul>
      {topics.map(({ id, label, icon }) => (
        <li key={id}>
          <Link
            href={helpPath(id)}
            state={OPENED}
            aria-current={active === id ? 'page' : undefined}
            onClick={onPick}
          >
            {ico(icon)}
            <span className="settings-nav-label">{label}</span>
            <ChevronRight className="icon settings-nav-go" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function HelpNav({ active }: { active: HelpTopicId }) {
  const [, navigate] = useLocation();
  const [query, setQuery] = useState('');
  const hits = searchHelp(query, helpText);
  return (
    <nav className="settings-nav" aria-label={t('Help topics')}>
      <input
        type="search"
        className="input"
        placeholder={t('Search help')}
        aria-label={t('Search help')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery('');
          if (e.key !== 'Enter' || !hits[0]) return;
          navigate(helpPath(hits[0].id), { state: OPENED });
          setQuery('');
        }}
      />
      {query.trim() ? (
        <div className="settings-hits">
          <p className="muted" role="status">
            {hits.length === 0
              ? t('No topic has these words.')
              : hits.length === 1
                ? t('1 topic')
                : t('{count} topics', { count: hits.length })}
          </p>
          <div className="settings-nav-list">
            <TopicLinks topics={hits} active={active} onPick={() => setQuery('')} />
          </div>
        </div>
      ) : (
        <div className="settings-nav-list">
          {HELP_GROUPS.map(({ label, topics }) => (
            <section key={label} aria-label={label}>
              <h2>{label}</h2>
              <TopicLinks topics={topics} active={active} />
            </section>
          ))}
        </div>
      )}
    </nav>
  );
}

function Section({ heading, text, steps, terms, keys }: HelpSection): ReactNode {
  return (
    <section className="help-section">
      {heading && <h3>{heading}</h3>}
      {steps && (
        <ol className="help-steps">
          {steps.map((step, i) => (
            <li key={i}>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
      {(terms || keys) && (
        <dl className="help-terms">
          {terms?.map((term) => (
            <div key={term.name}>
              <dt>{term.name}</dt>
              <dd>{term.text}</dd>
            </div>
          ))}
          {keys?.map((key) => (
            <div key={key.text}>
              <dt className="help-keys">
                {key.keys.map((name) => (
                  <kbd key={name} className="kbd">
                    {name}
                  </kbd>
                ))}
              </dt>
              <dd>{key.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {text?.map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
    </section>
  );
}

/** What each part of Emberline is for, in plain words, with a way to it. `projectId`: whose pages the links open. */
export function HelpPage({ projectId }: { projectId: string | null | undefined }) {
  const [param, , closeTopic] = useOverlayParam('topic');
  const topic = HELP_TOPICS.find((x) => x.id === param) ?? HELP_TOPICS[0]!;
  const { lead, sections, links = [] } = HELP[topic.id];
  const topicPage = useMediaQuery(SETTINGS_NARROW) && param !== null;
  const pageRef = useScrollTurns(topicPage);
  // Beside the list another topic starts at its top.
  const shown = useRef(topic.id);
  useLayoutEffect(() => {
    if (shown.current === topic.id) return;
    shown.current = topic.id;
    const scroller = pageRef.current?.closest('.content');
    if (scroller && !topicPage) scroller.scrollTop = 0;
  }, [topic.id, topicPage, pageRef]);

  // Without a project there is none of its pages to open.
  const hrefOf = (link: HelpLink) =>
    'to' in link
      ? link.to
      : projectId
        ? `${projectPath(projectId, link.page, link.query)}${link.hash ? `#${link.hash}` : ''}`
        : null;

  return (
    <div ref={pageRef} className="settings-page" data-open={param !== null}>
      <div className="settings-head">
        {topicPage && (
          <button
            type="button"
            className="btn btn-sm btn-ghost turn-back"
            aria-label={t('Back to Help')}
            onClick={() => closeTopic()}
          >
            <ArrowLeft className="icon" aria-hidden />
            {t('Help')}
          </button>
        )}
        <PageHeader title={topicPage ? topic.label : t('Help')} />
      </div>
      <div className="settings-layout">
        <HelpNav active={topic.id} />
        <div className="settings-content" role="region" aria-label={topic.label}>
          <article className="help-topic settings-panel">
            <header>
              <h2 className="settings-own-title">{topic.label}</h2>
              <p className="help-lead">{lead}</p>
            </header>
            {sections.map((section, i) => (
              <Section key={i} {...section} />
            ))}
            {links.some((link) => hrefOf(link)) && (
              <div className="help-links">
                {links.map((link) => {
                  const href = hrefOf(link);
                  return (
                    href && (
                      <Link key={link.label} href={href} className="btn">
                        {link.label}
                      </Link>
                    )
                  );
                })}
              </div>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}
