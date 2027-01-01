import type {
  AgentId,
  AgentModelId,
  AutoGenerateRoadmapResponse,
  BrainstormResponse,
  BrainstormSuggestion,
  CreateRoadmapItemBody,
  DispatchRoadmapItemsBody,
  DispatchRoadmapItemsResponse,
  ProjectRoadmapState,
  RoadmapItem,
  Run,
  UpdateRoadmapItemBody,
} from '@emberline/protocol';
import { useEffect, useRef, useState } from 'react';
import { api, ApiRequestError, errorMessage } from '../api';
import { useRuns, useTickets } from './liveData';
import { TOLD_MS, useApi } from './useApi';
import { milestoneTitle } from '../planFilter';
import { t } from '../i18n';

const PLANNING_TITLES = ['[Brainstorm]', '[Roadmap]', 'Brainstorm & Roadmap'];

/** A project's plan: its milestones and ideas, and everything that can be done with them. */
export function usePlan(projectId: string) {
  const root = `/api/projects/${projectId}/roadmap`;
  const { runs } = useRuns();
  /** What is being done now; one thing at a time. */
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [agentRunId, setAgentRunId] = useState<string>();

  const isOver = (run: Run) => Boolean(run.endedAt) || run.state === 'done' || run.state === 'failed';
  const planningRun = (runs ?? []).find(
    (run) =>
      run.projectId === projectId &&
      !isOver(run) &&
      (run.id === agentRunId || PLANNING_TITLES.some((title) => run.title?.includes(title))),
  );
  // Only an agent at work on the plan changes it behind the page's back; the rest is told.
  const query = useApi<ProjectRoadmapState>(root, planningRun || agentRunId ? 6_000 : TOLD_MS);
  const { refresh, setData } = query;
  /** The plan shows how far its tasks are, and a planning run writes it last when it ends. */
  const { tickets } = useTickets(projectId);
  const moved = `${planningRun?.id ?? ''} ${(tickets ?? []).map((x) => `${x.id}:${x.status}`).join()}`;
  const seen = useRef<string>(undefined);
  useEffect(() => {
    if (!tickets || !runs) return;
    if (seen.current !== undefined && seen.current !== moved) void refresh();
    seen.current = moved;
  }, [moved, tickets, runs, refresh]);
  const agentDone = Boolean(agentRunId && (runs ?? []).some((run) => run.id === agentRunId && isOver(run)));
  useEffect(() => {
    if (!agentDone) return;
    setAgentRunId(undefined);
    void refresh();
  }, [agentDone, refresh]);

  /** Does one thing and shows how it went. Resolves to whether it worked. */
  const act = async (name: string, work: () => Promise<string | void>): Promise<boolean> => {
    if (busy) return false;
    setBusy(name);
    setError(undefined);
    setNotice(undefined);
    try {
      const text = await work();
      if (text) setNotice(text);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  const change = async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) =>
    setData(await api<ProjectRoadmapState>(`${root}/${path}`, method, body));

  const dispatch = async (body: DispatchRoadmapItemsBody) => {
    const res = await api<DispatchRoadmapItemsResponse>(`${root}/dispatch`, 'POST', body);
    setData(res.roadmap);
    const count = res.createdTickets.length;
    const added = t(count === 1 ? '{count} task' : '{count} tasks', { count });
    if (!body.autoStart) return t('{added} added to the board.', { added });
    return res.startedRun
      ? t('Started. The rest follow in order as each one finishes.')
      : t('{added} ready on the board. Nothing could start yet.', { added });
  };

  return {
    plan: query.data,
    loadError: query.error,
    retry: refresh,
    busy,
    notice,
    error,
    /** An agent is writing the plan or its ideas now. */
    planningRun,
    planning: Boolean(planningRun ?? agentRunId),

    generate: (mode: 'instant' | 'agent') =>
      act(`generate-${mode}`, async () => {
        const res = await api<AutoGenerateRoadmapResponse>(`${root}/auto-generate`, 'POST', { mode });
        setData(res.roadmap);
        if (res.agentRun) setAgentRunId(res.agentRun.id);
        return mode === 'instant' ? t('The plan is updated from PROJECT.md.') : undefined;
      }),
    suggest: (mode: 'instant' | 'agent', focus: string) =>
      act(`suggest-${mode}`, async () => {
        const res = await api<BrainstormResponse>(`${root}/brainstorm`, 'POST', {
          mode,
          focus: focus.trim(),
          leadPersona: 'product_owner',
        });
        setData(res.roadmap);
        if (res.agentRun) setAgentRunId(res.agentRun.id);
      }),

    addMilestone: (title: string) => act('add', () => change('milestones', 'POST', { title })),
    renameMilestone: (id: string, title: string) =>
      act('milestone', () => change(`milestones/${id}`, 'PATCH', { title })),
    removeMilestone: (id: string) => act('milestone', () => change(`milestones/${id}`, 'DELETE')),
    addItem: (body: CreateRoadmapItemBody) => act('add', () => change('items', 'POST', body)),
    editItem: (id: string, body: UpdateRoadmapItemBody) =>
      act(id, () => change(`items/${id}`, 'PATCH', body)),
    removeItem: (id: string) => act(id, () => change(`items/${id}`, 'DELETE')),
    setDone: (item: RoadmapItem, done: boolean) =>
      act(item.id, async () => {
        const path = `items/${item.id}`;
        try {
          await change(path, 'PATCH', { status: done ? 'done' : 'planned' });
        } catch (e) {
          if (!(e instanceof ApiRequestError && e.code === 'merge_required')) throw e;
          const question = t(
            '{key} has work that may not be in the project yet. Mark it done without merging that work? To merge it, cancel and move the task to Done on the board.',
            { key: item.ticketKey ?? item.title },
          );
          if (window.confirm(question)) await change(path, 'PATCH', { status: 'done', withoutMerging: true });
        }
      }),
    setAgent: (id: string, preferredAgent: AgentId, preferredModel: AgentModelId) =>
      act(id, () => change(`items/${id}`, 'PATCH', { preferredAgent, preferredModel })),
    /** Puts items on the board, and starts them when asked to. */
    sendItems: (name: string, itemIds: string[], autoStart: boolean) =>
      act(name, () => dispatch({ itemIds, autoStart })),
    startIdeas: (name: string, suggestionIds: string[]) =>
      act(name, () => dispatch({ suggestionIds, autoStart: true })),
    addIdeaToBoard: (id: string) => act(id, () => dispatch({ suggestionIds: [id], autoStart: false })),
    clearIdeas: () => act('clear-ideas', () => change('items/__all_suggestions__', 'DELETE')),
    addIdea: (idea: BrainstormSuggestion) =>
      act(idea.id, async () => {
        const milestones = query.data?.milestones ?? [];
        const target = milestones.find((m) => m.code === idea.suggestedMilestoneCode);
        const added = await api<ProjectRoadmapState>(`${root}/items`, 'POST', {
          milestoneId: target?.id ?? 'auto',
          title: idea.title,
          description: `${idea.rationale}\n\n---\nImplementation Spec:\n${idea.implementationPrompt}`,
          category: idea.category,
          persona: idea.persona,
          preferredAgent: idea.preferredAgent,
          preferredModel: idea.preferredModel,
          priority: idea.impact === 'high' ? 3 : 2,
          status: 'planned',
        });
        await change(`items/${idea.id}`, 'DELETE');
        const place = added.milestones.find((m) => m.items.some((i) => i.title === idea.title));
        return place
          ? t('Added to {title}, not on the board yet.', { title: milestoneTitle(place) })
          : undefined;
      }),
  };
}

export type Plan = ReturnType<typeof usePlan>;
