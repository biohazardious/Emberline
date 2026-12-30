import {
  aboutChat,
  type AssistantChatId,
  type AwayState,
  BROWSER_CHECK_TITLE,
  ClientPresenceMessage,
  isBrowserCheck,
  type Notice,
  type ProjectNotice,
  type Run,
  type SchedulerState,
  type ServerEvent,
  type Ticket,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { AnalysisService } from '../analysis/service.js';
import type { AssistantService } from '../assistant/service.js';
import type { AwayService } from '../away/service.js';
import { type Changed, changes } from '../changes.js';
import { catalogEvents } from '../models/catalog.js';
import type { DeployService } from '../deploy/service.js';
import type { NoticeService } from '../notices/service.js';
import type { PresenceRegistry } from '../notifications/presence.js';
import type { RunService } from '../runs/service.js';
import type { Scheduler } from '../scheduler/service.js';
import type { TicketService } from '../tickets/service.js';
import { EVENTS_SEND_CAP, sendBounded } from './ws-send.js';

/** `/api/events`: single push channel for the UI (runs, tickets, scheduler); clients report presence on it. */
export function registerEventRoutes(
  app: FastifyInstance,
  runs: RunService,
  tickets: TicketService,
  scheduler: Scheduler,
  {
    presence,
    notices,
    away,
    assistant,
    deploy,
    analysis,
  }: {
    presence?: PresenceRegistry;
    notices?: NoticeService;
    away?: AwayService;
    assistant?: AssistantService;
    deploy?: DeployService;
    analysis?: AnalysisService;
  } = {},
): void {
  // One listener per open page; the other services lift their limit themselves.
  for (const service of [notices, away, assistant, deploy, analysis]) service?.setMaxListeners(0);
  app.get('/api/events', { websocket: true }, (socket) => {
    const id = Symbol('events-socket');
    const send = (event: ServerEvent) => void sendBounded(socket, event, EVENTS_SEND_CAP);
    // Attention is computed once per emit (memoised on the payload), not once per connected socket.
    // A failure there must not escape into RunService.record: the client gets the plain run.
    const onRun = (run: Run) => {
      let withAttention = run;
      let prompt = '';
      try {
        // Its text can be long, and a page needs of it only what the run is about.
        if (isBrowserCheck(run)) prompt = BROWSER_CHECK_TITLE;
        withAttention = runs.attentionOf(run);
      } catch (err) {
        app.log.error({ err, runId: run.id }, 'events: computing run attention failed');
      }
      send({ type: 'run', run: { ...withAttention, prompt } });
    };
    const onRunRemoved = (runId: string) => send({ type: 'run_removed', id: runId });
    const onTicket = (ticket: Ticket) => send({ type: 'ticket', ticket });
    const onTicketRemoved = (t: { id: string; projectId: string }) => send({ type: 'ticket_removed', ...t });
    const onScheduler = (state: SchedulerState) => send({ type: 'scheduler', scheduler: state });
    const onNotice = (notice: ProjectNotice) => send({ type: 'project_notice', notice });

    const onNotices = (list: Notice[]) => send({ type: 'notices', notices: list });
    const onAway = (state: AwayState) => send({ type: 'away', ...state });
    const onAssistant = (chat: AssistantChatId) => send({ type: 'assistant', ...aboutChat(chat) });
    const onDeploy = (projectId: string) => send({ type: 'deploy', projectId });
    const onAnalysis = (projectId: string) => send({ type: 'analysis', projectId });
    const onModels = () => send({ type: 'models' });
    const onChanged = (what: Changed) => send({ type: what });

    runs.on('run', onRun);
    notices?.on('change', onNotices);
    away?.on('change', onAway);
    assistant?.on('change', onAssistant);
    deploy?.on('change', onDeploy);
    analysis?.on('change', onAnalysis);
    catalogEvents.on('change', onModels);
    changes.on('change', onChanged);
    runs.on('removed', onRunRemoved);
    tickets.on('ticket', onTicket);
    tickets.on('removed', onTicketRemoved);
    tickets.on('notice', onNotice);
    scheduler.on('state', onScheduler);

    // A bad message is ignored; the socket stays open.
    socket.on('message', (raw: unknown) => {
      let data: unknown;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }
      const parsed = ClientPresenceMessage.safeParse(data);
      if (parsed.success) presence?.set(id, parsed.data);
    });
    socket.on('close', () => {
      presence?.remove(id);
      runs.off('run', onRun);
      notices?.off('change', onNotices);
      away?.off('change', onAway);
      assistant?.off('change', onAssistant);
      deploy?.off('change', onDeploy);
      analysis?.off('change', onAnalysis);
      catalogEvents.off('change', onModels);
      changes.off('change', onChanged);
      runs.off('removed', onRunRemoved);
      tickets.off('ticket', onTicket);
      tickets.off('removed', onTicketRemoved);
      tickets.off('notice', onNotice);
      scheduler.off('state', onScheduler);
    });
  });
}
