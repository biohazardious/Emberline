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
} from '@emberline/protocol';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { useRuns } from './liveData';
import { useApi } from './useApi';

const PLANNING_TITLES = ['[Brainstorm]', '[Roadmap]', 'Brainstorm & Roadmap'];

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A project's plan: its milestones and ideas, and everything that can be done with them. */
export function usePlan(projectId: string) {
  const root = `/api/projects/${projectId}/roadmap`;
  const query = useApi<ProjectRoadmapState>(root, 6_000);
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
  const { refresh, setData } = query;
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
    const added = count(res.createdTickets.length, 'task');
    if (!body.autoStart) return `${added} added to the board.`;
    return res.startedRun
      ? 'Started. The rest follow in order as each one finishes.'
      : `${added} ready on the board. Nothing could start yet.`;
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
        return mode === 'instant' ? 'The plan is updated from PROJECT.md.' : undefined;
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
    removeMilestone: (id: string) => act('milestone', () => change(`milestones/${id}`, 'DELETE')),
    addItem: (body: CreateRoadmapItemBody) => act('add', () => change('items', 'POST', body)),
    removeItem: (id: string) => act(id, () => change(`items/${id}`, 'DELETE')),
    setDone: (item: RoadmapItem, done: boolean) =>
      act(item.id, () => change(`items/${item.id}`, 'PATCH', { status: done ? 'done' : 'planned' })),
    setAgent: (id: string, preferredAgent: AgentId, preferredModel: AgentModelId) =>
      act(id, () => change(`items/${id}`, 'PATCH', { preferredAgent, preferredModel })),
    /** Puts items on the board, and starts them when asked to. */
    sendItems: (name: string, itemIds: string[], autoStart: boolean) =>
      act(name, () => dispatch({ itemIds, autoStart })),
    startIdeas: (name: string, suggestionIds: string[]) =>
      act(name, () => dispatch({ suggestionIds, autoStart: true })),
    clearIdeas: () => act('clear-ideas', () => change('items/__all_suggestions__', 'DELETE')),
    addIdea: (idea: BrainstormSuggestion) =>
      act(idea.id, async () => {
        const milestones = query.data?.milestones ?? [];
        const target =
          milestones.find((m) => m.code === idea.suggestedMilestoneCode) ?? milestones[1] ?? milestones[0];
        await change('items', 'POST', {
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
        return target ? `Added to ${target.title}.` : undefined;
      }),
  };
}

export type Plan = ReturnType<typeof usePlan>;
