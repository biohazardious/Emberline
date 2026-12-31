import {
  aboutChat,
  type AssistantChatId,
  type AssistantMessage,
  type AssistantMode,
  type AssistantView,
  chatOf,
  groupChat,
  groupOfChat,
  HIDDEN_SECRET,
  type Project,
  type ProjectGroup,
} from '@emberline/protocol';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, MessageCircle, Paperclip, Search, X } from 'lucide-react';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'wouter';
import { leftAfterSend } from '../../answer';
import { api, errorMessage } from '../../api';
import { onOpenAssistantChat } from '../../assistantChat';
import { NARROW, useMediaQuery } from '../../hooks/mediaQuery';
import { assistantChatUrl, CHAT_PART, latestInChatUrl } from '../../hooks/liveData';
import { useApi } from '../../hooks/useApi';
import { useModalFocus } from '../../hooks/useModalFocus';
import { ViewErrorBanner, ViewLoadingState } from '../ErrorBoundary';
import { CopyCode, Markdown } from '../Markdown';
import { settingsPath } from '../settings/sections';
import { MoreMenu } from '../ui/MoreMenu';
import { Select } from '../ui/Select';
import { formatTokensCompact } from '../quota/QuotaUsageDetails';
import { droppedFiles, pastedFiles } from '../wizard/materials';
import { MaterialList } from '../wizard/MaterialList';
import { ChatSearch } from './ChatSearch';
import { fetchFile, FileChips, fileUrl, useFileViewer } from './FileChips';
import { opensIn } from './viewable';
import { type ChatFiles, useChatFiles } from './files';
import { panelBeside, useMovable } from './movable';
import { GoBackDialog } from './GoBackDialog';
import { MessageActions } from './MessageActions';
import { ModeMenu } from './ModeMenu';
import { PanelResizer, usePanelSize } from './PanelResizer';
import { ProposalCard } from './ProposalCard';
import { ReportText } from './RequestNews';
import './assistant.css';
import { toastError } from '../../toast';
import { t, tServer } from '../../i18n';
import { dayName } from '../../time';

/** Pages whose lower edge is taken: a message box, a terminal, an editor. */
const FULL_PAGE = /^\/(runs|terminals)\/|^\/projects\/[^/]+\/code/;
/** Git too, once its commits and the open one stand side by side; the same width as in git-page.css. */
const GIT_PAGE = /^\/projects\/[^/]+\/git/;
/** Its page is about the whole group, so its chat is too. */
const GROUP_PAGE = /^\/groups\/([^/?#]+)/;
/** On a phone, where its start button stands there. */
const ANALYSIS_PAGE = /^\/projects\/[^/]+\/analysis/;
const GIT_COLUMNS = '(min-width: 1081px)';

/**
 * The assistant's round button on every page, and its chat. It follows the project or group of the page until
 * the person picks another one.
 */
export function Assistant({
  location,
  pageProject,
  projects,
  groups,
}: {
  location: string;
  pageProject: string | null;
  projects: readonly Project[];
  groups: readonly ProjectGroup[];
}) {
  const view = useApi<AssistantView>('/api/assistant', 60_000);
  const narrow = useMediaQuery(NARROW);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<{ page: AssistantChatId; chat: AssistantChatId }>();
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [searching, setSearching] = useState(false);
  const [seen, setSeen] = useState<Record<string, number>>({});
  /** The chats whose older messages were asked for too. */
  const [wholeChats, setWholeChats] = useState<ReadonlySet<string>>(new Set());
  const button = useRef<HTMLButtonElement>(null);
  // Where a page needs its lower edge, the button stands in the sidebar, on a phone in the project's bar.
  const gitColumns = useMediaQuery(GIT_COLUMNS);
  const fullPage =
    FULL_PAGE.test(location) ||
    (gitColumns && GIT_PAGE.test(location)) ||
    (narrow && ANALYSIS_PAGE.test(location));
  const place = !fullPage ? 'corner' : narrow ? 'bar' : 'side';
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setSlot(place === 'corner' ? null : document.getElementById(`assistant-${place}`));
  }, [place, pageProject, projects]);

  const pageGroup = GROUP_PAGE.exec(location)?.[1];
  const page = pageProject ?? (pageGroup ? groupChat(decodeURIComponent(pageGroup)) : null);
  // There is nothing to say to a group without projects.
  const managed = groups.filter((g) => g.projects.length > 0);
  const nameOf = (chat: AssistantChatId): string | undefined => {
    const groupId = groupOfChat(chat);
    return groupId === null
      ? projects.find((p) => p.id === chat)?.name
      : managed.find((g) => g.id === groupId)?.name;
  };
  const chosen = picked && picked.page === page ? picked.chat : page;
  const chatId = nameOf(chosen) === undefined ? null : chosen;
  // An open card says what a yes covers, and that depends on settings which can change meanwhile.
  const key = chatId ?? '';
  // What is begun for one project stays with it.
  const files = useChatFiles(key);
  const draft = drafts[key] ?? '';
  const setDraft: Dispatch<SetStateAction<string>> = (next) =>
    setDrafts((all) => ({ ...all, [key]: typeof next === 'function' ? next(all[key] ?? '') : next }));
  const whole = wholeChats.has(key);
  const chat = useApi<AssistantMessage[]>(
    whole ? assistantChatUrl(chatId) : latestInChatUrl(chatId),
    (list) =>
      list?.some((m) => m.state === 'thinking' || (m.decision === 'open' && !m.gone)) ? 3_000 : false,
    open,
  );
  const client = useQueryClient();
  const showWhole = async () => {
    const url = assistantChatUrl(chatId);
    client.setQueryData(['api', url], await api<AssistantMessage[]>(url));
    setWholeChats((before) => new Set(before).add(key));
  };
  const earlier = !whole && (chat.data?.length ?? 0) >= CHAT_PART;
  const last = chat.data?.at(-1);
  const answered = last?.role === 'assistant' && last.state !== 'thinking' ? last.id : 0;
  useEffect(() => {
    if (open && answered > 0) setSeen((before) => ({ ...before, [key]: answered }));
  }, [open, key, answered]);

  // Someone wrote in another chat, here or on another device.
  const latest = view.data?.latest ?? null;
  const [known, setKnown] = useState<number>();
  const loaded = view.data !== undefined;
  const lastId = latest?.id ?? 0;
  const lastHere = latest !== null && chatOf(latest) === chatId;
  const elsewhere = latest !== null && !lastHere ? { id: latest.id, chat: chatOf(latest) } : null;
  useEffect(() => {
    // What was there when the page opened is no news here either.
    if (loaded) setKnown((before) => (before === undefined || (open && lastHere) ? lastId : before));
  }, [loaded, open, lastHere, lastId]);
  const newest = latest === null ? 0 : latest.thinking ? latest.id - 1 : latest.id;
  const [first, setFirst] = useState<number>();
  // What was there when the page opened is no news.
  if (loaded && first === undefined) setFirst(newest);
  const unread = !open && lastHere && newest > Math.max(seen[key] ?? 0, first ?? newest);
  const other =
    elsewhere && elsewhere.id > (known ?? Infinity)
      ? { ...elsewhere, name: nameOf(elsewhere.chat) ?? t('All projects') }
      : null;
  const movable = useMovable(place === 'corner', narrow);
  const panelSize = usePanelSize();

  useEffect(
    () =>
      onOpenAssistantChat((chat) => {
        setPicked({ page, chat });
        setOpen(true);
      }),
    [page],
  );

  // On a phone the chat covers the page, so a link in it leads out.
  useEffect(() => {
    if (narrow) setOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);

  if (!view.data || !view.data.enabled) return null;
  const { size } = panelSize;
  const { grow, ...beside } = movable.place
    ? {
        ...panelBeside(movable.place, { width: innerWidth, height: innerHeight }, size),
        right: 'auto',
        bottom: 'auto',
      }
    : {
        // In its corner; assistant.css keeps it inside the window.
        grow: { x: 'left', y: 'up' } as const,
        '--chat-width': `${size.width}px`,
        '--chat-height': `${size.height}px`,
      };
  const projectOptions = projects.map((p) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  ));
  const news = unread || (!open && other !== null);
  const opener = (
    <button
      ref={button}
      type="button"
      className={place === 'side' ? 'nav-item assistant-row' : 'assistant-button'}
      data-place={place}
      data-unread={news || undefined}
      aria-expanded={open}
      aria-label={news ? t('Assistant, new answer') : t('Assistant')}
      title={t('Assistant')}
      data-dragging={movable.dragging || undefined}
      style={
        movable.place
          ? { left: movable.place.x, top: movable.place.y, right: 'auto', bottom: 'auto' }
          : undefined
      }
      {...movable.handlers}
      onClick={() => {
        if (!movable.wasDragged()) setOpen(!open);
      }}
    >
      {place === 'side' ? (
        <>
          <span className="nav-icon">
            <MessageCircle className="icon" aria-hidden />
          </span>
          <span className="nav-label">{t('Assistant')}</span>
        </>
      ) : (
        <MessageCircle className="icon" aria-hidden />
      )}
    </button>
  );
  return (
    <>
      {place === 'corner' ? opener : slot && createPortal(opener, slot)}
      {open && (
        <Panel
          modal={narrow}
          place={place}
          style={beside as CSSProperties}
          files={files}
          onClose={() => {
            setOpen(false);
            button.current?.focus();
          }}
        >
          <header className="assistant-head">
            <h2>{t('Assistant')}</h2>
            <Select
              className="input"
              aria-label={t('What the chat is about')}
              value={key}
              onChange={(chat) => setPicked({ page, chat: chat || null })}
            >
              <option value="">{t('All projects')}</option>
              {managed.length > 0 && (
                <optgroup label={t('Groups')}>
                  {managed.map((g) => (
                    <option key={g.id} value={groupChat(g.id)!}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {managed.length > 0 ? (
                <optgroup label={t('Projects')}>{projectOptions}</optgroup>
              ) : (
                projectOptions
              )}
            </Select>
            {(chat.data?.length ?? 0) > 0 && (
              <button
                type="button"
                className="icon-btn"
                aria-label={t('Search this chat')}
                title={t('Search this chat')}
                aria-pressed={searching}
                onClick={() => {
                  setSearching(!searching);
                  if (!searching && earlier) showWhole().catch((e: unknown) => toastError(errorMessage(e)));
                }}
              >
                <Search className="icon" aria-hidden />
              </button>
            )}
            <ChatMenu chat={chatId} empty={!chat.data?.length} onCleared={() => chat.setData([])} />
            <button
              type="button"
              className="icon-btn"
              aria-label={t('Close')}
              onClick={() => {
                setOpen(false);
                button.current?.focus();
              }}
            >
              <X className="icon" aria-hidden />
            </button>
          </header>
          {!narrow && <PanelResizer grow={grow} {...panelSize} />}
          {other && (
            <button
              type="button"
              className="assistant-other"
              onClick={() => setPicked({ page, chat: other.chat })}
            >
              {t('New message in {chat}', { chat: other.name })}
            </button>
          )}
          <Chat
            key={key}
            chat={chatId}
            messages={chat.data}
            showEarlier={earlier ? showWhole : undefined}
            error={chat.error}
            groups={groups}
            projects={projects}
            searching={searching && (chat.data?.length ?? 0) > 0}
            stopSearching={() => setSearching(false)}
            draft={draft}
            setDraft={setDraft}
            files={files}
            setMessages={(next) =>
              chat.setData(Array.isArray(next) && !whole ? next.slice(-CHAT_PART) : next)
            }
            refresh={chat.refresh}
            ready={view.data.ready.length > 0}
            mode={view.data.mode}
            setMode={async (mode) => view.setData(await api('/api/assistant', 'PATCH', { mode }))}
          />
        </Panel>
      )}
    </>
  );
}

function Panel({
  modal,
  place,
  style,
  files,
  onClose,
  children,
}: {
  modal: boolean;
  place: string;
  style: CSSProperties;
  files: ChatFiles;
  onClose: () => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return modal ? (
    <Sheet onClose={onClose}>{children}</Sheet>
  ) : (
    <section
      className="assistant-panel"
      data-place={place}
      style={style}
      data-drop={over || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        files.add(droppedFiles(e.dataTransfer));
      }}
      role="dialog"
      aria-label={t('Assistant')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        // A file that is open over the chat closes first.
        if ((e.target as Element).closest('dialog')) return;
        e.preventDefault();
        onClose();
      }}
    >
      {children}
    </section>
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useModalFocus(ref, onClose);
  // A phone's keyboard lies over the page: the chat ends where it begins, or it would hide the buttons.
  useLayoutEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return;
    const fit = () => {
      const sheet = ref.current;
      if (!sheet) return;
      const log = sheet.querySelector('.assistant-log');
      const atEnd = log && log.scrollHeight - log.scrollTop - log.clientHeight < 40;
      // Zoomed in, the person looks at a part of it.
      const covered = Math.abs(seen.scale - 1) < 0.01 && seen.height < window.innerHeight - 1;
      Object.assign(
        sheet.style,
        covered
          ? { top: `${seen.offsetTop}px`, bottom: 'auto', height: `${seen.height}px` }
          : { top: '', bottom: '', height: '' },
      );
      if (atEnd) log.scrollTop = log.scrollHeight;
    };
    fit();
    seen.addEventListener('resize', fit);
    seen.addEventListener('scroll', fit);
    return () => {
      seen.removeEventListener('resize', fit);
      seen.removeEventListener('scroll', fit);
    };
  }, []);
  return (
    <section
      ref={ref}
      className="assistant-panel assistant-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={t('Assistant')}
    >
      {children}
    </section>
  );
}

function ChatMenu({
  chat,
  empty,
  onCleared,
}: {
  chat: AssistantChatId;
  empty: boolean;
  onCleared: () => void;
}) {
  const [, navigate] = useLocation();
  const [error, setError] = useState<string>();
  return (
    <>
      <MoreMenu
        compact
        ariaLabel={t('More for this chat')}
        items={[
          {
            id: 'assistant-new',
            label: t('New chat'),
            description: t('Empties this one. Its tasks stay.'),
            disabled: empty,
            onSelect: () => {
              if (!window.confirm(t('Empty this chat? Its messages cannot be brought back.'))) return;
              setError(undefined);
              api(assistantChatUrl(chat), 'DELETE')
                .then(onCleared)
                .catch((e: unknown) => setError(errorMessage(e)));
            },
          },
          {
            id: 'assistant-settings',
            label: t('Assistant settings'),
            onSelect: () => navigate(settingsPath('assistant')),
          },
        ]}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function Chat({
  chat,
  messages,
  showEarlier,
  error: loadError,
  groups,
  projects,
  searching,
  stopSearching,
  draft,
  setDraft,
  files,
  setMessages,
  refresh,
  ready,
  mode,
  setMode,
}: {
  chat: AssistantChatId;
  messages: AssistantMessage[] | undefined;
  /** Loads the messages before these, when there may be some. */
  showEarlier: (() => Promise<void>) | undefined;
  error: unknown;
  groups: readonly ProjectGroup[];
  projects: readonly Project[];
  searching: boolean;
  stopSearching: () => void;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  files: ChatFiles;
  setMessages: (
    next: AssistantMessage[] | ((before: AssistantMessage[] | undefined) => AssistantMessage[] | undefined),
  ) => void;
  refresh: () => Promise<void>;
  /** An agent can answer. */
  ready: boolean;
  mode: AssistantMode;
  setMode: (mode: AssistantMode) => Promise<void>;
}) {
  const { projectId, groupId } = aboutChat(chat);
  const log = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const { open, viewer } = useFileViewer();
  const [error, setError] = useState<string>();
  // News of a request can come in between.
  const last = messages?.findLast((m) => !m.report);
  const thinking = last?.state === 'thinking';
  const touch = useMediaQuery('(pointer: coarse)');

  useEffect(() => {
    // A phone would open its keyboard over the chat.
    if (!touch) box.current?.focus();
  }, [touch]);
  // Who reads further up stays there when something new comes.
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const toEnd = () => {
    following.current = true;
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  };
  useLayoutEffect(() => {
    if (following.current) toEnd();
  }, [messages?.length, last?.state]);

  // The messages that come in above leave what is read where it is.
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const heightBefore = useRef<number | null>(null);
  const loadEarlier = async () => {
    setLoadingEarlier(true);
    setError(undefined);
    try {
      await showEarlier?.();
    } catch (e) {
      setError(errorMessage(e));
    }
    setLoadingEarlier(false);
  };
  const firstId = messages?.[0]?.id;
  useLayoutEffect(() => {
    const box = log.current;
    if (box && heightBefore.current !== null && !following.current)
      box.scrollTop += box.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [firstId]);

  // What it did without a press shows on every open page, as after one.
  const client = useQueryClient();
  const done = messages
    ?.filter(
      ({ decision, proposal }) =>
        decision === 'started' &&
        (proposal?.kind === 'settings' ||
          proposal?.kind === 'actions' ||
          (proposal?.kind === 'tasks' && proposal.newProject !== undefined) ||
          (proposal?.kind === 'group_tasks' && proposal.newProjects !== undefined)),
    )
    .at(-1)?.id;
  const known = useRef<number | null>(null);
  const loaded = messages !== undefined;
  useEffect(() => {
    if (!loaded) return;
    if (known.current !== null && (done ?? 0) > known.current) void client.invalidateQueries();
    known.current = done ?? 0;
  }, [client, loaded, done]);

  const send = async (text: string) => {
    const own = text === draft;
    const sentFiles = own ? files.files : [];
    const attached = sentFiles.length > 0;
    if (busy || thinking || !(text.trim() || attached)) return;
    setBusy(true);
    setError(undefined);
    try {
      following.current = true;
      setMessages(
        await api<AssistantMessage[]>('/api/assistant/messages', 'POST', {
          projectId,
          ...(groupId ? { groupId } : {}),
          text,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(attached ? { files: await files.encode() } : {}),
        }),
      );
      if (own) {
        setDraft((now) => leftAfterSend(text, now));
        for (const file of sentFiles) files.remove(file.id);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  };
  const changed = (message: AssistantMessage) =>
    setMessages((before) => before?.map((m) => (m.id === message.id ? message : m)));
  const stopAnswer = async (id: number) => {
    setError(undefined);
    try {
      changed(await api<AssistantMessage>(`/api/assistant/messages/${id}/stop-answer`, 'POST', {}));
    } catch (e) {
      setError(errorMessage(e));
      void refresh();
    }
  };
  const retry = async (id: number) => {
    setError(undefined);
    try {
      changed(await api<AssistantMessage>(`/api/assistant/messages/${id}/retry`, 'POST', {}));
    } catch (e) {
      setError(errorMessage(e));
      void refresh();
    }
  };
  const [backTo, setBackTo] = useState<AssistantMessage>();
  const goBack = async ({ id, text, files: attached }: AssistantMessage) => {
    // First, because they are deleted with their message.
    const kept = await Promise.all(
      attached
        .filter((file) => !file.gone)
        .map(async ({ id: file, name, mimeType }) => ({
          name,
          file: new File([await fetchFile(fileUrl(file))], name, { type: mimeType }),
        })),
    );
    const left = await api<AssistantMessage[]>(`/api/assistant/messages/${id}/go-back`, 'POST', {});
    following.current = true;
    setMessages(left);
    setDraft(draft.trim() ? `${text}\n\n${draft}` : text);
    if (kept.length > 0) files.add(kept);
  };
  const whatNext = t('What should I do next?');

  return (
    <CopyCode value>
      {searching && <ChatSearch log={log} messages={messages} onClose={stopSearching} />}
      <div
        ref={log}
        className="assistant-log"
        role="log"
        aria-label={t('Messages')}
        onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
          const below = scrollHeight - scrollTop - clientHeight;
          following.current = below < 40;
          setAway(below > 160);
        }}
      >
        {!messages && loadError === undefined && <ViewLoadingState compact />}
        {messages?.length === 0 && (
          <div className="assistant-welcome">
            <p>{t('What do you want to do?')}</p>
            <p className="muted small">
              {groupId
                ? t('One message can reach every project of this group, or only those it concerns.')
                : t('For example: add a theme with a background color, and test it.')}
            </p>
            <p className="muted small">
              {groupId
                ? t('For example: show when a product was added, in the shop and in its API.')
                : t('Or change a setting: ask me before anything is merged.')}
            </p>
            <p className="muted small">
              {ready
                ? t('One of your agents answers. It counts toward your usage limit, only while you write.')
                : t('No agent is ready to answer yet.')}{' '}
              <Link href={settingsPath(ready ? 'assistant' : 'providers')}>
                {ready ? t('Choose who answers') : t('Set up an agent')}
              </Link>
            </p>
          </div>
        )}
        {showEarlier && (
          <button
            type="button"
            className="btn btn-sm btn-ghost assistant-earlier"
            disabled={loadingEarlier}
            onClick={() => {
              heightBefore.current = log.current?.scrollHeight ?? null;
              void loadEarlier();
            }}
          >
            {loadingEarlier ? t('Loading…') : t('Show earlier messages')}
          </button>
        )}
        {messages?.map((message, i) => {
          const day = dayName(message.createdAt);
          return (
            <Fragment key={message.id}>
              {day !== (i === 0 ? t('Today') : dayName(messages[i - 1]!.createdAt)) && (
                <p className="assistant-day">{day}</p>
              )}
              <div className="assistant-message" data-role={message.role}>
                <span className="sr-only">{message.role === 'person' ? t('You') : t('Assistant')}</span>
                {message.state === 'thinking' ? (
                  <Thinking onStop={() => stopAnswer(message.id)} />
                ) : message.state === 'failed' ? (
                  <>
                    <p className="form-error">{tServer(message.text)}</p>
                    {message.id === last?.id && (
                      <div className="assistant-card-actions">
                        <button type="button" className="btn btn-sm" onClick={() => void retry(message.id)}>
                          {t('Try again')}
                        </button>
                        <Link href={settingsPath('assistant')} className="btn btn-sm btn-ghost">
                          {t('Choose who answers')}
                        </Link>
                      </div>
                    )}
                  </>
                ) : message.role === 'person' ? (
                  <>
                    {message.text && <p className="assistant-said">{message.text}</p>}
                    {message.text.includes(HIDDEN_SECRET) && (
                      <p className="muted small">
                        {t(
                          'Emberline took a password or key out of this message, so nobody reads it here. Enter it in the field of a card.',
                        )}
                      </p>
                    )}
                    <FileChips files={message.files} />
                  </>
                ) : (
                  <>
                    {message.report ? (
                      <ReportText report={message.report} projectId={message.projectId} projects={projects} />
                    ) : (
                      <Markdown text={message.text} />
                    )}
                    {message.unseen.length > 0 && (
                      <p className="muted small">
                        {t(
                          '{name} could not look into {files}. Agents that work on a task still get the originals.',
                          {
                            name: message.by ?? t('The model'),
                            files: message.unseen.join(', '),
                          },
                        )}
                      </p>
                    )}
                    {message.refused && (
                      <p className="muted small">
                        {t('Emberline left out what it proposed: {reason}', {
                          reason: tServer(message.refused),
                        })}
                      </p>
                    )}
                    <ProposalCard message={message} groups={groups} projects={projects} onChanged={changed} />
                  </>
                )}
                {message.state === 'answered' && (
                  <MessageActions
                    message={message}
                    onGoBack={
                      message.role === 'person' && !busy && !thinking ? () => setBackTo(message) : undefined
                    }
                  />
                )}
              </div>
            </Fragment>
          );
        })}
        {loadError !== undefined && !messages && (
          <ViewErrorBanner
            compact
            label={t('Could not load this chat')}
            error={loadError}
            onRetry={refresh}
          />
        )}
      </div>
      {backTo && messages && (
        <GoBackDialog
          message={backTo}
          messages={messages}
          onGoBack={() => goBack(backTo)}
          onClose={() => setBackTo(undefined)}
        />
      )}
      <form
        className="assistant-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        {away && (
          <button
            type="button"
            className="icon-btn assistant-to-end"
            aria-label={t('Go to the newest message')}
            title={t('Go to the newest message')}
            onClick={toEnd}
          >
            <ArrowDown className="icon" aria-hidden />
          </button>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {files.problems.map((problem) => (
          <p key={problem} className="form-error" role="alert">
            {problem}
          </p>
        ))}
        <MaterialList
          materials={files.files}
          notes={files.files.map((file) =>
            file.tokens ? t('about {n} tokens', { n: formatTokensCompact(file.tokens) }) : undefined,
          )}
          onOpen={(m) =>
            opensIn({ name: m.name, mimeType: m.mimeType }) === 'here'
              ? () => open({ name: m.name, mimeType: m.mimeType, load: () => Promise.resolve(m.file) })
              : undefined
          }
          onRemove={busy ? undefined : files.remove}
        />
        {viewer}
        <div className="assistant-ask">
          <textarea
            ref={box}
            className="input"
            rows={1}
            maxLength={4_000}
            aria-label={t('Message to the assistant')}
            placeholder={t('Write a message')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const pasted = pastedFiles(e.clipboardData);
              if (pasted.length === 0) return;
              e.preventDefault();
              files.add(pasted);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || touch || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void send(draft);
            }}
          />
          <ModeMenu
            mode={mode}
            onChange={(next) => {
              setError(undefined);
              setMode(next).catch((e: unknown) => setError(errorMessage(e)));
            }}
          />
          <label className="icon-btn wizard-file" title={t('Attach files')}>
            <Paperclip className="icon" aria-hidden />
            <span className="sr-only">{t('Attach files')}</span>
            <input
              type="file"
              className="wizard-file-input"
              multiple
              disabled={busy}
              onChange={(e) => {
                files.add([...(e.target.files ?? [])].map((file) => ({ file, name: file.name })));
                e.target.value = '';
              }}
            />
          </label>
          {draft.trim() || files.files.length > 0 ? (
            <button type="submit" className="btn btn-primary" disabled={busy || thinking}>
              {t('Send')}
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              disabled={busy || thinking}
              onClick={() => void send(whatNext)}
            >
              {t('What next?')}
            </button>
          )}
        </div>
      </form>
    </CopyCode>
  );
}

/** After this long the chat says that it is still at work. */
const LONG_ANSWER_MS = 20_000;

function Thinking({ onStop }: { onStop: () => Promise<void> }) {
  const [long, setLong] = useState(false);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), LONG_ANSWER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <>
      <p className="assistant-thinking muted">{t('Thinking…')}</p>
      {long && (
        <p className="muted small" role="status">
          {t('A big plan can take several minutes. You can close the chat, the answer will wait here.')}
        </p>
      )}
      <div className="assistant-card-actions">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={stopping}
          onClick={() => {
            setStopping(true);
            void onStop().finally(() => setStopping(false));
          }}
        >
          {t('Stop')}
        </button>
      </div>
    </>
  );
}
