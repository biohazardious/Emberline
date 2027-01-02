import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  AgentId,
  type AgentModelId,
  activePersonas,
  type AgentPersona,
  personaBase,
  resolvePersona,
  type AutoGenerateRoadmapBody,
  type AutoGenerateRoadmapResponse,
  type BrainstormRequestBody,
  type BrainstormResponse,
  type BrainstormSuggestion,
  BrainstormSuggestionsFile,
  coerceModelForProvider,
  pickModelForProvider,
  type CreateMilestoneBody,
  type CreateRoadmapItemBody,
  type DispatchRoadmapItemsBody,
  type DispatchRoadmapItemsResponse,
  type FactorySettings,
  GeneratedRoadmapFile,
  OTHER_TASKS_MILESTONE,
  type Project,
  type ProjectRoadmapState,
  type RoadmapCategory,
  type RoadmapItem,
  type RoadmapMilestone,
  type Ticket,
  type UpdateMilestoneBody,
  type UpdateRoadmapItemBody,
} from '@emberline/protocol';
import { KeyedMutex } from '../keyed-mutex.js';
import { chainOf } from './settings.js';
import { ROUTE_TAG } from '../runs/route.js';
import { keepRejected, readAgentFile } from './agent-files.js';
import { readProjectText, writeProjectText } from './project-text.js';
import type { TicketService } from '../tickets/service.js';
import { listWorkspaceFilesFlat, readProjectBlueprint } from './service.js';

/** `own`: the person named it, so no generated plan gives it another name. */
type StoredMilestone = RoadmapMilestone & { own?: boolean };

interface StoredRoadmapFile {
  visionSummary?: string;
  milestones: StoredMilestone[];
  suggestions: BrainstormSuggestion[];
  /** Titles of the ideas a person dismissed or made tasks of: an agent's file does not bring them back. */
  decidedIdeas?: string[];
  /** Tasks on the board that a person took out of the plan: reading the board does not bring them back. */
  removedTickets?: string[];
  updatedAt: string;
}

const ROADMAP_REL_PATH = '.emberline/roadmap.json';

/** Every read-modify-write of a project's roadmap.json runs under this per-project lock. */
const roadmapLock = new KeyedMutex();

function lockedByProject<A extends [Project, ...unknown[]], R>(fn: (...args: A) => Promise<R>) {
  return (...args: A): Promise<R> => roadmapLock.run(args[0].id, () => fn(...args));
}
export const BRAINSTORM_OUT_REL_PATH = '.emberline/brainstorm-suggestions.json';
const ROADMAP_GEN_OUT_REL_PATH = '.emberline/roadmap-generated.json';
/** What an agent asked for a plan or for ideas writes. */
const PLANNING_OUT_REL_PATHS = [ROADMAP_GEN_OUT_REL_PATH, BRAINSTORM_OUT_REL_PATH];
/** When such a file was last taken into each project's plan. */
const planningTakenAt = new Map<string, number>();

function defaultRoutingForPersona(
  persona: AgentPersona,
  fSettings?: FactorySettings,
): {
  preferredAgent: AgentId;
  preferredModel: AgentModelId;
} {
  if (fSettings) {
    const enabled: AgentId[] = fSettings.enabledProviders?.length ? fSettings.enabledProviders : ['claude'];
    const route = chainOf(fSettings, persona)[0]!;
    const preferredAgent: AgentId = enabled.includes(route.agent) ? route.agent : (enabled[0] ?? 'claude');
    const rawModel = route.model;
    const preferredModel =
      preferredAgent === route.agent
        ? coerceModelForProvider(preferredAgent, rawModel, persona)
        : pickModelForProvider(preferredAgent, rawModel, persona);
    return { preferredAgent, preferredModel };
  }
  switch (personaBase(persona)) {
    case 'product_owner':
    case 'architect':
      return { preferredAgent: 'claude', preferredModel: 'fable' };
    case 'ui_ux':
    case 'coder':
    case 'dba':
    case 'security':
      return { preferredAgent: 'claude', preferredModel: 'opus' };
    case 'qa':
      return { preferredAgent: 'claude', preferredModel: 'sonnet' };
    default:
      return { preferredAgent: 'claude', preferredModel: 'opus' };
  }
}

/** The personas an agent may give an item to, as its JSON example spells them. */
const personaChoices = (): string =>
  activePersonas()
    .filter((p) => p.id !== 'product_owner')
    .map((p) => p.id)
    .join('|');

function categoryForPersona(persona: AgentPersona): RoadmapCategory {
  const base = personaBase(persona);
  if (base === 'ui_ux') return 'ui_ux';
  if (base === 'architect' || base === 'product_owner' || base === 'dba') return 'architecture';
  if (base === 'qa' || base === 'security') return 'qa_security';
  return 'feature';
}

export function inferPersonaAndCategoryFromText(text: string): {
  persona: AgentPersona;
  category: RoadmapCategory;
  priority: 1 | 2 | 3;
} {
  const lower = text.toLowerCase();
  const priority: 1 | 2 | 3 = /\b(urgent|critical|core|blocker|security|crash)\b/.test(lower) ? 3 : 2;

  if (/\b(test|qa|e2e|playwright|vitest|pytest|regression|coverage|assertion|verify)\b/.test(lower)) {
    return { persona: 'qa', category: 'qa_security', priority };
  }
  if (/\b(security|auth|oauth|jwt|rbac|permission|csrf|xss|encryption|audit|checksum|sha256)\b/.test(lower)) {
    return { persona: 'security', category: 'qa_security', priority: 3 };
  }
  if (/\b(database|sql|sqlite|postgres|schema|migration|query|table|drizzle|prisma|redis)\b/.test(lower)) {
    return { persona: 'dba', category: 'architecture', priority };
  }
  if (
    /\b(ui|ux|css|layout|theme|dark mode|responsive|modal|animation|canvas|hud|menu|screen|widget|design|polish)\b/.test(
      lower,
    )
  ) {
    return { persona: 'ui_ux', category: 'ui_ux', priority };
  }
  if (
    /\b(architecture|blueprint|refactor|protocol|contract|openapi|pipeline|dag|router|orchestrator|sdk)\b/.test(
      lower,
    )
  ) {
    return { persona: 'architect', category: 'architecture', priority };
  }
  if (/\b(performance|optimize|fps|latency|memory|cache|speed)\b/.test(lower)) {
    return { persona: 'coder', category: 'performance', priority };
  }
  return { persona: 'coder', category: 'feature', priority };
}

function milestoneIndexForPersona(persona: AgentPersona): number {
  const base = personaBase(persona);
  if (base === 'product_owner' || base === 'architect') return 0; // M1
  if (base === 'coder' || base === 'dba') return 1; // M2
  if (base === 'ui_ux') return 2; // M3
  return 3; // M4 (qa / security)
}

function extractVisionFromBlueprint(project: Project, blueprintContent: string): string {
  if (project.description && project.description.trim().length > 10) {
    return project.description.trim();
  }
  const match = /##\s*1\.\s*Product Vision[^\n]*\n+([\s\S]*?)(?:\n---|\n##\s|$)/i.exec(blueprintContent);
  if (match?.[1]?.trim()) {
    return match[1].trim().slice(0, 600);
  }
  return `${project.name} — Autonomous multi-agent software project orchestrated by Emberline.`;
}

const LEGACY_STATIC_SUGGESTION_TITLES = new Set([
  'hardware bus scanner (i2c/spi/uart), address probing & crc/ack verification',
  'safe eeprom / chip register dump, hex backup & read-after-write verification',
  'interactive serial / web-serial diagnostic console & status led patterns',
  'pre-flight os/kernel compatibility check & non-destructive dry-run mode (--dry-run)',
  'atomic backup snapshot, checksum verification & automatic rollback on failure',
  'structured cli flags, ansi progress telemetry & unattended cron/init hook',
  'multi-monitor window positioning, always-on-top overlay & display geometry manager',
  'system tray controller, global keyboard shortcuts & live preset switcher',
  'cross-platform packaging, crash-safe config store & hardware-accelerated rendering',
  'capability-based multi-agent router, model tier fallback & token cost ledger',
  'dag task pipeline executor, shared context memory & tool call inspector',
  'multi-step form workflow, strict schema validation & draft auto-save',
  'role-based access control (rbac), approval status pipeline & audit trail',
  'interactive data grid, advanced multi-filter search & csv/pdf report export',
  'openapi / swagger interactive documentation & strict boundary validation',
  'database indexing, migration safety & query performance optimization',
  'rate limiting, structured audit logging & security hardening',
  'power-up collectibles (shield bubble, coin magnet, slow-mo & score 2x)',
  'unlockable skins, particle trails & customization shop modal',
  'boss waves, elite modifiers & branching specialization tech tree',
  'webaudio synthesizer sfx, visual juice & persistent high-score leaderboard',
  'responsive ux polish, keyboard navigation & empty/error state ergonomics',
  'state export / import (json snapshot) & diagnostics summary view',
  'end-to-end automated test suite & zero-warning build hardening',
  'dynamic day/night weather & parallax biome transitions',
  'daily challenge seed mode & ghost run comparison',
  'combo multiplier, near-miss bonus & Fever mode',
  'achievement badges, stats dashboard & milestone toasts',
  'interactive mini-map, wave preview & range indicators',
  'replay ghost recorder & shareable run summary card',
  'haptic screen-shake, floating combat/score text & juice settings',
  'accessibility suite: high-contrast palette, keybind remapper & speed control',
  'interactive tutorial overlay, help modal & keyboard shortcut bar',
  'performance telemetry overlay (fps / frame-time graph) & object pooling',
]);

const PRIMARY_DOMAINS = [
  'game_interactive',
  'embedded_iot',
  'cli_tool',
  'mobile_desktop',
  'ai_agents',
  'api_service',
  'fullstack',
] as const;
type PrimaryDomain = (typeof PRIMARY_DOMAINS)[number];

function detectPrimaryProjectDomain(
  project: Project,
  blueprintContent: string,
  fileNamesLower: string,
): PrimaryDomain {
  const appType = project.appType;
  if (
    appType === 'game_interactive' ||
    appType === 'embedded_iot' ||
    appType === 'cli_tool' ||
    appType === 'mobile_desktop' ||
    appType === 'ai_agents' ||
    appType === 'api_service'
  ) {
    return appType;
  }
  if (appType === 'library') {
    return 'api_service';
  }

  // Inspect only the project name, description, and top heading of PROJECT.md with strict word boundaries
  const headerSnippet =
    `${project.name} ${project.description ?? ''} ${blueprintContent.slice(0, 600)}`.toLowerCase();

  if (/\b(flappy|arcade|endless-runner|tower-defense|phaser|pixi|game|gameplay)\b/.test(headerSnippet)) {
    return 'game_interactive';
  }
  if (
    /\b(esp32|esp8266|arduino|platformio|stm32|firmware|eeprom|i2c|uart|microcontroller)\b/.test(
      headerSnippet,
    ) ||
    /\bplatformio\.ini\b|\.ino\b/.test(fileNamesLower)
  ) {
    return 'embedded_iot';
  }
  if (/\b(driver-updater|kernel|zfs|systemd|cli-tool|shell-tool)\b/.test(headerSnippet)) {
    return 'cli_tool';
  }
  if (/\b(tauri|electron|flutter|react-native|qt|desktop-app|mobile-app)\b/.test(headerSnippet)) {
    return 'mobile_desktop';
  }
  if (/\b(multi-agent|agentic|mcp-server|llm-orchestrator)\b/.test(headerSnippet)) {
    return 'ai_agents';
  }
  if (/\b(fastapi|microservice|grpc|rest-api)\b/.test(headerSnippet)) {
    return 'api_service';
  }
  return 'fullstack';
}

/**
 * Generates codebase-aware, domain-intelligent brainstorming suggestions when explicitly requested
 * by the user via Instant Synthesize (`mode === 'instant'`).
 */
export async function synthesizeBrainstormSuggestions(
  project: Project,
  blueprintContent: string,
  existingTitles: Set<string>,
  focus = '',
  currentSuggestionTitles = new Set<string>(),
  fSettings?: FactorySettings,
): Promise<BrainstormSuggestion[]> {
  const files = await listWorkspaceFilesFlat(project.path).catch(() => []);
  const fileNamesLower = files.map((f) => f.path.toLowerCase()).join(' ');
  const domain = detectPrimaryProjectDomain(project, blueprintContent, fileNamesLower);

  const candidates: Array<Omit<BrainstormSuggestion, 'id'>> = [];

  // 0. If user typed a specific focus query, generate 3 tailored suggestions for that exact topic
  if (focus.trim()) {
    const cleanFocus = focus.trim();
    candidates.push(
      {
        title: `Core Implementation: ${cleanFocus.slice(0, 72)}`,
        rationale: `Implements "${cleanFocus}" in ${project.name} following the existing architecture in PROJECT.md.`,
        implementationPrompt: `Read PROJECT.md and inspect the codebase structure of ${project.name}. Design and implement the following capability end-to-end: "${cleanFocus}". Maintain clean module boundaries and verify the project's build/test pipeline when finished.`,
        category: 'feature',
        impact: 'high',
        effort: 'medium',
        persona: 'coder',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M2',
      },
      {
        title: `UI/UX & Interaction Polish: ${cleanFocus.slice(0, 64)}`,
        rationale: `Delivers a clean, responsive user interface and interaction flow for "${cleanFocus}".`,
        implementationPrompt: `Read PROJECT.md and implement the user-facing interface, visual feedback, and ergonomics for: "${cleanFocus}". Verify the build passes cleanly.`,
        category: 'ui_ux',
        impact: 'high',
        effort: 'medium',
        persona: 'ui_ux',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M3',
      },
      {
        title: `Automated Verification & Edge-Case Tests: ${cleanFocus.slice(0, 56)}`,
        rationale: `Verifies "${cleanFocus}" with automated tests and build checks.`,
        implementationPrompt: `Verify the implementation of "${cleanFocus}" in ${project.name}. Add automated tests covering happy paths and edge cases, and run the project's build/test suite to confirm zero regressions.`,
        category: 'qa_security',
        impact: 'medium',
        effort: 'small',
        persona: 'qa',
        preferredAgent: 'claude',
        preferredModel: 'sonnet',
        suggestedMilestoneCode: 'M4',
      },
    );
  }

  // 1. Extract any unchecked markdown checklist items (`- [ ] ...`) directly from PROJECT.md
  const uncheckedRegex = /^[\t ]*[-*]\s+\[\s\]\s+(.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = uncheckedRegex.exec(blueprintContent)) !== null) {
    const rawLine = (match[1] ?? '').replace(/\*\*/g, '').trim();
    if (rawLine.length < 8 || rawLine.length > 140) continue;
    candidates.push({
      title: checklistTitle(rawLine),
      rationale: `Uncompleted specification item extracted directly from ${project.name}'s PROJECT.md blueprint.`,
      implementationPrompt: `Read PROJECT.md and implement this pending specification item in ${project.name}: "${rawLine}". Mark it completed when verified.`,
      category: 'feature',
      impact: 'high',
      effort: 'medium',
      persona: 'coder',
      preferredAgent: 'claude',
      preferredModel: 'opus',
      suggestedMilestoneCode: 'M2',
    });
    if (candidates.length >= 8) break;
  }

  // 2. Domain-specific suggestions strictly for the single detected primary domain
  if (domain === 'embedded_iot') {
    candidates.push(
      {
        title: `Bus Protocol Handshake & CRC Verification for ${project.name}`,
        rationale:
          'Validates connected hardware bus addresses, device signatures, and ACK/CRC framing before register writes.',
        implementationPrompt:
          'Read PROJECT.md and implement hardware bus address probing, device ID validation, timeout retries, and CRC/ACK checks.',
        category: 'architecture',
        impact: 'high',
        effort: 'medium',
        persona: 'architect',
        preferredAgent: 'claude',
        preferredModel: 'fable',
        suggestedMilestoneCode: 'M1',
      },
      {
        title: `Safe Register/EEPROM Backup Dump & Read-After-Write Verification`,
        rationale:
          'Backs up original register/EEPROM bytes first, writes in page-aligned chunks, and verifies byte-for-byte.',
        implementationPrompt:
          'Implement a Read -> Backup Dump -> Write -> Verify state machine with hex dump output and automatic abort on mismatch.',
        category: 'feature',
        impact: 'high',
        effort: 'medium',
        persona: 'coder',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M2',
      },
    );
  } else if (domain === 'cli_tool') {
    candidates.push(
      {
        title: `Pre-Flight System Check & Non-Destructive Dry-Run Mode (--dry-run)`,
        rationale:
          'Validates environment prerequisites before mutating system state and previews commands via --dry-run.',
        implementationPrompt:
          'Read PROJECT.md and implement pre-flight environment checks and a --dry-run mode that logs planned operations without mutating state.',
        category: 'architecture',
        impact: 'high',
        effort: 'medium',
        persona: 'architect',
        preferredAgent: 'claude',
        preferredModel: 'fable',
        suggestedMilestoneCode: 'M1',
      },
      {
        title: `SHA256 Checksum Verification & Automatic Rollback on Failure`,
        rationale:
          'Backs up current state, verifies checksums, and rolls back automatically if post-install validation fails.',
        implementationPrompt:
          'Implement SHA256 checksum verification, pre-update backup, post-install health check, and automatic rollback on failure.',
        category: 'qa_security',
        impact: 'high',
        effort: 'medium',
        persona: 'security',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M4',
      },
    );
  } else if (domain === 'mobile_desktop') {
    candidates.push(
      {
        title: `Multi-Display Window Geometry & Persistent Profile Manager`,
        rationale:
          'Saves window bounds, display selection, always-on-top state, and user presets in local configuration.',
        implementationPrompt:
          'Read PROJECT.md and implement window geometry persistence, display positioning controls, and saved user presets.',
        category: 'feature',
        impact: 'high',
        effort: 'medium',
        persona: 'coder',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M2',
      },
      {
        title: `System Tray Controls, Global Hotkeys & Smooth Rendering Optimization`,
        rationale:
          'Provides quick tray/shortcut access and minimizes CPU/GPU usage during continuous rendering.',
        implementationPrompt:
          'Implement system tray controls, keyboard shortcuts, and frame-pacing optimization.',
        category: 'ui_ux',
        impact: 'high',
        effort: 'medium',
        persona: 'ui_ux',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M3',
      },
    );
  } else if (domain === 'ai_agents') {
    candidates.push(
      {
        title: `Capability-Based Multi-Agent Router & Token Telemetry Ledger`,
        rationale:
          'Routes tasks across specialized agents/models with automatic fallback and per-run token accounting.',
        implementationPrompt:
          'Read PROJECT.md and implement a capability-based agent router with fallback handling and token/cost telemetry.',
        category: 'architecture',
        impact: 'high',
        effort: 'medium',
        persona: 'architect',
        preferredAgent: 'claude',
        preferredModel: 'fable',
        suggestedMilestoneCode: 'M1',
      },
      {
        title: `Live Agent Execution Timeline & Structured Handoff Inspector`,
        rationale:
          'Visualizes multi-step agent handoffs, tool calls, and intermediate artifacts in real time.',
        implementationPrompt:
          'Implement a real-time execution timeline and structured handoff inspector for agent runs.',
        category: 'ui_ux',
        impact: 'high',
        effort: 'medium',
        persona: 'ui_ux',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M3',
      },
    );
  } else if (domain === 'game_interactive') {
    candidates.push(
      {
        title: `New Interactive Mechanics, Power-Ups & Progression Loop for ${project.name}`,
        rationale:
          'Expands core replayability with collectible power-ups, dynamic difficulty scaling, and milestone rewards.',
        implementationPrompt: `Read PROJECT.md and inspect ${project.name}. Implement collectible power-ups, smooth difficulty progression, and visual HUD indicators.`,
        category: 'feature',
        impact: 'high',
        effort: 'medium',
        persona: 'coder',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M2',
      },
      {
        title: `Visual Polish, Smooth Animations & Audio Feedback for ${project.name}`,
        rationale:
          'Enhances visual responsiveness, particle feedback, and sound/haptic polish across all screens.',
        implementationPrompt: `Read PROJECT.md and refine the visual animations, transitions, and sound/particle feedback in ${project.name}.`,
        category: 'ui_ux',
        impact: 'high',
        effort: 'small',
        persona: 'ui_ux',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M3',
      },
      {
        title: `Mobile/Desktop Viewport Responsiveness & Automated QA Check for ${project.name}`,
        rationale:
          'Ensures crisp scaling across mobile and desktop aspect ratios and verifies zero console errors.',
        implementationPrompt: `Verify responsive scaling, touch/keyboard input handling, and zero runtime errors across ${project.name}.`,
        category: 'qa_security',
        impact: 'high',
        effort: 'small',
        persona: 'qa',
        preferredAgent: 'claude',
        preferredModel: 'sonnet',
        suggestedMilestoneCode: 'M4',
      },
    );
  } else if (domain === 'api_service') {
    candidates.push(
      {
        title: `Schema Validation, OpenAPI Contracts & Health Diagnostics for ${project.name}`,
        rationale:
          'Provides strict request/response schema validation, standardized error envelopes, and health endpoints.',
        implementationPrompt: `Read PROJECT.md and add strict request/response validation, standardized error handling, and API documentation for ${project.name}.`,
        category: 'architecture',
        impact: 'high',
        effort: 'medium',
        persona: 'architect',
        preferredAgent: 'claude',
        preferredModel: 'fable',
        suggestedMilestoneCode: 'M1',
      },
      {
        title: `Integration Test Suite, Rate Limiting & Query Optimization`,
        rationale: 'Verifies all service endpoints under load and hardens security and database performance.',
        implementationPrompt: `Implement integration tests, rate limiting, and query optimizations for ${project.name}.`,
        category: 'qa_security',
        impact: 'high',
        effort: 'small',
        persona: 'qa',
        preferredAgent: 'claude',
        preferredModel: 'sonnet',
        suggestedMilestoneCode: 'M4',
      },
    );
  } else {
    // fullstack / web_saas / portal / forms
    candidates.push(
      {
        title: `Workflow Validation, Status Pipeline & Data Export for ${project.name}`,
        rationale:
          'Strengthens core user workflows with strict form/input validation, status tracking, and CSV/JSON export.',
        implementationPrompt: `Read PROJECT.md and implement end-to-end workflow validation, status transitions, and data export for ${project.name}.`,
        category: 'feature',
        impact: 'high',
        effort: 'medium',
        persona: 'coder',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M2',
      },
      {
        title: `Responsive Dashboard UX, Filtering & Error Boundary Polish for ${project.name}`,
        rationale:
          'Improves layout responsiveness, search/filter ergonomics, and loading/error states across all views.',
        implementationPrompt: `Read PROJECT.md and enhance the UI layout, filtering controls, and responsive states in ${project.name}.`,
        category: 'ui_ux',
        impact: 'high',
        effort: 'small',
        persona: 'ui_ux',
        preferredAgent: 'claude',
        preferredModel: 'opus',
        suggestedMilestoneCode: 'M3',
      },
    );
  }

  const notInRoadmap = candidates.filter((c) => !existingTitles.has(c.title.toLowerCase()));
  const unseen = notInRoadmap.filter((c) => !currentSuggestionTitles.has(c.title.toLowerCase()));
  const alreadyShown = notInRoadmap.filter((c) => currentSuggestionTitles.has(c.title.toLowerCase()));
  const ordered = [...unseen, ...alreadyShown];

  return ordered.slice(0, 5).map((c) => {
    const route = defaultRoutingForPersona(c.persona, fSettings);
    return {
      ...c,
      preferredAgent: route.preferredAgent,
      preferredModel: route.preferredModel,
      id: `sug-${randomUUID().slice(0, 8)}`,
    };
  });
}

const GENERIC_LEGACY_MS_TITLES = new Set([
  'foundation, blueprint & system architecture',
  'core domain, services & primary workflows',
  'user interface, api/cli surface & experience',
  'qa verification, security & release readiness',
]);

function buildDomainMilestones(
  project: Project,
  blueprintContent: string,
  fileNamesLower = '',
): Array<{ id: string; code: string; title: string; description: string }> {
  return milestonesOfDomain(project, detectPrimaryProjectDomain(project, blueprintContent, fileNamesLower));
}

function milestonesOfDomain(
  project: Project,
  domain: PrimaryDomain,
): Array<{ id: string; code: string; title: string; description: string }> {
  if (domain === 'game_interactive') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — Game Loop, Physics & Core Architecture`,
        description: 'Canvas/WebGL rendering loop, input handling, entity state machine, and core physics.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Gameplay Mechanics, Obstacles, Progression & Scoring',
        description: 'Core gameplay challenges, collision detection, scoring multipliers, and progression.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'HUD, Visual Juice, Audio SFX & Menus',
        description: 'Start/pause/game-over screens, particle effects, WebAudio SFX, and high-score UI.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'Responsive Controls, Playtest & Release Verification',
        description:
          'Desktop/mobile viewport scaling, 60 FPS optimization, and automated playtest verification.',
      },
    ];
  }
  if (domain === 'embedded_iot') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — Hardware Pinout, Bus & Firmware Architecture`,
        description: 'MCU/board configuration, I2C/SPI/UART bus initialization, and protocol framing.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Driver Logic, Sensor/Memory I/O & State Machine',
        description: 'Register read/write workflows, non-blocking state machines, and buffer management.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'Serial Telemetry, Diagnostic CLI & Status Indicators',
        description: 'Interactive serial console, status LED/OLED feedback, and diagnostic commands.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'CRC/Safety Verification, Watchdog & Firmware Build',
        description: 'Read-after-write verification, fault recovery, and clean firmware compilation.',
      },
    ];
  }
  if (domain === 'cli_tool') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — CLI Argument Parser & Pre-Flight Architecture`,
        description: 'Subcommand structure, configuration loading, and environment/OS compatibility checks.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Core Execution Engine, Automation & Dry-Run Workflow',
        description: 'Primary command execution, idempotent operations, and non-destructive --dry-run mode.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'Terminal UX, ANSI Progress Telemetry & Structured Output',
        description:
          'Clear progress indicators, human-readable & --json output modes, and actionable error messages.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'Rollback Safety, Checksum Verification & Test Suite',
        description: 'Backup/restore safety, checksum validation, and automated CLI integration tests.',
      },
    ];
  }
  if (domain === 'mobile_desktop') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — Native Shell, Windowing & State Architecture`,
        description: 'Application shell, IPC/bridge contracts, and persistent configuration storage.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Core Desktop/Mobile Features & System Integration',
        description: 'Primary functional modules, native OS integration, and background worker flows.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'Responsive Interface, Tray/Shortcuts & Theme Polish',
        description: 'Polished native-feeling UI, global keyboard shortcuts, and smooth animations.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'Cross-Platform Packaging, Performance & QA Suite',
        description: 'Startup performance, memory footprint optimization, and build packaging verification.',
      },
    ];
  }
  if (domain === 'ai_agents') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — Agent Protocol, Tooling & Router Architecture`,
        description: 'Model/provider contracts, capability routing, and context/prompt orchestration.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Execution Pipeline, Memory Store & Tool Dispatch',
        description: 'Multi-step task execution, tool call handlers, and state persistence.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'Control Console, Live Telemetry & Trace Inspector',
        description: 'Interactive operator UI/CLI, live run telemetry, and token/cost visibility.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'Guardrails, Fallback Resilience & Evaluation Suite',
        description: 'Rate-limit fallbacks, output validation, and automated end-to-end verification.',
      },
    ];
  }
  if (domain === 'api_service') {
    return [
      {
        id: 'ms-m1',
        code: 'M1',
        title: `${project.name} — Service Schema, Contracts & Data Layer`,
        description: 'API contracts, request/response schemas, and database models/migrations.',
      },
      {
        id: 'ms-m2',
        code: 'M2',
        title: 'Core Endpoints, Domain Services & Business Logic',
        description: 'Primary REST/RPC handlers, domain workflows, and background processing.',
      },
      {
        id: 'ms-m3',
        code: 'M3',
        title: 'OpenAPI Docs, Developer Ergonomics & Status Dashboard',
        description: 'Interactive API documentation, health/metrics endpoints, and client ergonomics.',
      },
      {
        id: 'ms-m4',
        code: 'M4',
        title: 'Auth Hardening, Rate Limiting & Integration Tests',
        description: 'Authentication/authorization checks, boundary validation, and automated API tests.',
      },
    ];
  }
  return [
    {
      id: 'ms-m1',
      code: 'M1',
      title: `${project.name} — Architecture, Data Schema & Core Setup`,
      description: 'Project blueprint (PROJECT.md), data models, API contracts, and build pipeline.',
    },
    {
      id: 'ms-m2',
      code: 'M2',
      title: 'Core Domain Logic, Services & Primary Workflows',
      description: 'End-to-end business logic, persistence layer, and primary application features.',
    },
    {
      id: 'ms-m3',
      code: 'M3',
      title: 'Interactive UI/UX, Views & Responsive Polish',
      description: 'User-facing views, interactive forms/controls, filtering, and visual ergonomics.',
    },
    {
      id: 'ms-m4',
      code: 'M4',
      title: 'Automated QA, Security Hardening & Release Readiness',
      description: 'End-to-end verification, edge-case handling, and zero-error production build.',
    },
  ];
}

/** What a ready-made title says after the project's name, which may have changed since. */
const afterName = (title: string) =>
  title
    .replace(/^.* — /, '')
    .trim()
    .toLowerCase();

let readyMadeTitles: Set<string> | undefined;

/** Whether Emberline named this milestone from the kind of project, not the person or an agent. */
function isReadyMade(project: Project, ms: StoredMilestone): boolean {
  readyMadeTitles ??= new Set([
    ...GENERIC_LEGACY_MS_TITLES,
    ...PRIMARY_DOMAINS.flatMap((d) => milestonesOfDomain(project, d).map((m) => afterName(m.title))),
  ]);
  return !ms.own && readyMadeTitles.has(afterName(ms.title));
}

const isOver = (ms: StoredMilestone) => ms.items.length > 0 && ms.items.every((i) => i.status === 'done');

function otherTasks(stored: StoredRoadmapFile): StoredMilestone {
  let ms = stored.milestones.find((m) => m.id === OTHER_TASKS_MILESTONE);
  if (!ms) {
    ms = {
      id: OTHER_TASKS_MILESTONE,
      code: 'OTHER',
      title: 'Tasks without a milestone',
      description: '',
      status: 'planned',
      items: [],
    };
    stored.milestones.push(ms);
  }
  return ms;
}

/**
 * Where a task goes that names no milestone: the one being worked on, else the first that is not done.
 * The milestones older versions made for every project only count where there are no others.
 */
function milestoneForTask(
  project: Project,
  stored: StoredRoadmapFile,
  persona: AgentPersona,
): StoredMilestone {
  const named = stored.milestones.filter((m) => m.id !== OTHER_TASKS_MILESTONE);
  const chosen = named.filter((m) => !isReadyMade(project, m));
  const open = chosen.filter((m) => !isOver(m));
  const active = open.find((m) => m.items.some((i) => i.status === 'in_progress' || i.status === 'done'));
  if (open.length > 0) return active ?? open[0]!;
  if (chosen.length === 0 && named.length > 0) {
    return named[milestoneIndexForPersona(persona)] ?? named[0]!;
  }
  return otherTasks(stored);
}

function nextCode(stored: StoredRoadmapFile): string {
  let n = stored.milestones.filter((m) => m.id !== OTHER_TASKS_MILESTONE).length + 1;
  while (stored.milestones.some((m) => m.code === `M${n}`)) n++;
  return `M${n}`;
}

function addMilestone(
  stored: StoredRoadmapFile,
  input: { code?: string; title: string; description?: string; own?: boolean },
): StoredMilestone {
  const free = input.code && !stored.milestones.some((m) => m.code === input.code);
  const ms: StoredMilestone = {
    id: `ms-${randomUUID().slice(0, 8)}`,
    code: free ? input.code! : nextCode(stored),
    title: input.title,
    description: input.description ?? '',
    status: 'planned',
    items: [],
    ...(input.own ? { own: true } : {}),
  };
  stored.milestones.push(ms);
  return ms;
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The four milestones a new PROJECT.md starts with; they say nothing about this project. */
const TEMPLATE_CHECKLIST =
  /^M[1-4] — (Foundation & Architecture|Core Domain & Data Layer|User Interface \/ API Surface|QA, Security & Polish):/;
const DECIDED_IDEAS_KEPT = 500;

const ideaKey = (title: string) => title.trim().toLowerCase();

function decideIdeas(stored: StoredRoadmapFile, ideas: readonly BrainstormSuggestion[]): void {
  const keys = [...(stored.decidedIdeas ?? []), ...ideas.map((s) => ideaKey(s.title))];
  stored.decidedIdeas = [...new Set(keys)].slice(-DECIDED_IDEAS_KEPT);
}

/** An item of a checklist in PROJECT.md as the title of a task, and how it is told apart from the others. */
const checklistTitle = (text: string) => text.slice(0, 110).trim();

const TEMPLATE_CHECKLIST_HEADING = 'Milestones & Delivery Checklist';

/** Adds the checklists of PROJECT.md, each under a milestone named as the heading above it. */
function addChecklists(
  project: Project,
  stored: StoredRoadmapFile,
  blueprintContent: string,
  seenTitles: Set<string>,
  fSettings?: FactorySettings,
): void {
  let heading = '';
  for (const line of blueprintContent.split('\n')) {
    const headingMatch = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      heading = headingMatch[1]!
        .replace(/\*\*/g, '')
        .replace(/^\d+(\.\d+)*[.)]\s+/, '')
        .trim()
        .slice(0, 200);
      continue;
    }
    const match = /^[\t ]*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (!match) continue;
    const text = match[2]!.replace(/\*\*/g, '').trim();
    if (text.length < 6 || text.length > 150 || TEMPLATE_CHECKLIST.test(text)) continue;
    const title = checklistTitle(text);
    if (seenTitles.has(title.toLowerCase())) continue;
    seenTitles.add(title.toLowerCase());
    const inferred = inferPersonaAndCategoryFromText(text);
    const ms =
      heading && heading !== TEMPLATE_CHECKLIST_HEADING
        ? (stored.milestones.find((m) => sameTitle(m.title, heading)) ??
          addMilestone(stored, { title: heading, own: true }))
        : milestoneForTask(project, stored, inferred.persona);
    const routing = defaultRoutingForPersona(inferred.persona, fSettings);
    ms.items.push({
      id: `item-${randomUUID().slice(0, 8)}`,
      milestoneId: ms.id,
      title,
      description: `Specification item from PROJECT.md: "${text}". Implement and verify against the project build gate.`,
      category: inferred.category,
      persona: inferred.persona,
      preferredAgent: routing.preferredAgent,
      preferredModel: routing.preferredModel,
      priority: inferred.priority,
      status: match[1]!.toLowerCase() === 'x' ? 'done' : 'planned',
      ticketId: null,
      ticketKey: null,
      createdAt: new Date().toISOString(),
    });
  }
}

/** A plan starts with what is there: the checklists of PROJECT.md. The board's tasks are added on reading. */
function seedInitialRoadmap(
  project: Project,
  blueprintContent: string,
  projectTickets: Ticket[],
  fSettings?: FactorySettings,
): StoredRoadmapFile {
  const stored: StoredRoadmapFile = {
    visionSummary: extractVisionFromBlueprint(project, blueprintContent),
    milestones: [],
    suggestions: [],
    updatedAt: new Date().toISOString(),
  };
  const onBoard = new Set(projectTickets.map((t) => t.title.trim().toLowerCase()));
  addChecklists(project, stored, blueprintContent, onBoard, fSettings);
  return stored;
}

/**
 * The items a project's roadmap file holds, as written (no seed, no upgrade); none when it is
 * unreadable. A hand-edited file can hold anything, so entries that are not objects are left out.
 */
export async function storedRoadmapItems(projectPath: string): Promise<Partial<RoadmapItem>[]> {
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  try {
    const raw = await readProjectText(projectPath, ROADMAP_REL_PATH);
    const stored: unknown = JSON.parse(raw ?? 'null');
    if (!isObject(stored) || !Array.isArray(stored.milestones)) return [];
    return stored.milestones.flatMap((m: unknown) =>
      isObject(m) && Array.isArray(m.items) ? (m.items as unknown[]).filter(isObject) : [],
    ) as Partial<RoadmapItem>[];
  } catch {
    return [];
  }
}

/** Notes what has to come before an item. What is not in the plan, or would wait for itself, is left out. */
function setNeeds(stored: StoredRoadmapFile, id: string, ids: readonly string[]): void {
  const items = new Map(stored.milestones.flatMap((m) => m.items).map((item) => [item.id, item]));
  const leadsTo = (from: string, seen = new Set<string>()): boolean => {
    if (from === id) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (items.get(from)?.dependsOn ?? []).some((next) => leadsTo(next, seen));
  };
  const item = items.get(id);
  if (item) item.dependsOn = [...new Set(ids)].filter((other) => items.has(other) && !leadsTo(other));
}

/** Passes the order of the plan on to the tasks: to those made now, and to those that waited for one of them. */
function orderTasks(
  stored: StoredRoadmapFile,
  ticketService: TicketService,
  made: ReadonlySet<string>,
): void {
  const items = stored.milestones.flatMap((m) => m.items);
  const taskOf = new Map(items.map((item) => [item.id, item.ticketId]));
  for (const item of items) {
    const ticket = item.dependsOn?.length && item.ticketId ? ticketService.find(item.ticketId) : undefined;
    if (!ticket || ticket.status === 'done') continue;
    for (const needed of item.dependsOn!) {
      const id = taskOf.get(needed);
      if (!id || !(made.has(id) || made.has(ticket.id)) || !ticketService.find(id)) continue;
      const now = ticketService.get(ticket.id).dependsOn;
      if (now.includes(id)) continue;
      try {
        ticketService.update(ticket.id, { dependsOn: [...now, id] });
      } catch {
        // On the board a person made the other one wait for this one: theirs counts.
      }
    }
  }
}

async function readOrInitRoadmapFile(
  project: Project,
  ticketService: TicketService,
): Promise<StoredRoadmapFile> {
  const filePath = path.join(project.path, ROADMAP_REL_PATH);
  const blueprint = await readProjectBlueprint(project);
  const projectTickets = ticketService.list(project.id);
  const fSettings = ticketService.factorySettings();

  let stored: StoredRoadmapFile | null = null;
  let dirty = false;
  if (existsSync(filePath)) {
    try {
      const raw = await readProjectText(project.path, ROADMAP_REL_PATH);
      stored = JSON.parse(raw ?? 'null') as StoredRoadmapFile | null;
    } catch (error) {
      // Behind a linked `.emberline` lies a file that is not the project's: it stays as it is.
      if (await isLink(path.dirname(filePath))) throw error;
      // Keep the unreadable file for recovery instead of silently replacing it with a fresh seed.
      await rename(filePath, `${filePath}.corrupt-${Date.now()}`).catch(() => undefined);
      stored = null;
    }
  }

  if (!stored || !Array.isArray(stored.milestones)) {
    stored = seedInitialRoadmap(project, blueprint.content, projectTickets, fSettings);
    dirty = true;
  }

  // An item given to a persona deleted since belongs to its stand-in.
  for (const entry of [...stored.milestones.flatMap((m) => m.items), ...(stored.suggestions ?? [])]) {
    const persona = resolvePersona(entry.persona);
    if (persona !== entry.persona) {
      entry.persona = persona;
      dirty = true;
    }
  }

  // Purge any legacy pre-seeded static template suggestions so projects start clean/empty until user brainstorms
  if (Array.isArray(stored.suggestions) && stored.suggestions.length > 0) {
    const beforeSugLen = stored.suggestions.length;
    stored.suggestions = stored.suggestions.filter(
      (s) => !LEGACY_STATIC_SUGGESTION_TITLES.has(s.title.trim().toLowerCase()),
    );
    if (stored.suggestions.length !== beforeSugLen) {
      dirty = true;
    }
  }

  const enabledProviders = fSettings.enabledProviders?.length
    ? fSettings.enabledProviders
    : (['claude'] as AgentId[]);

  // Check if an AI Architect agent wrote `.emberline/roadmap-generated.json`
  const agentRoadmapGenPath = path.join(project.path, ROADMAP_GEN_OUT_REL_PATH);
  const generated = await readAgentFile(project.path, ROADMAP_GEN_OUT_REL_PATH, GeneratedRoadmapFile);
  if (generated) {
    planningTakenAt.set(project.id, Date.now());
    const read = generated;
    if (!read.ok) {
      ticketService.noticeProject(
        project.id,
        await keepRejected(project.path, ROADMAP_GEN_OUT_REL_PATH, read.issue),
      );
    } else {
      const parsed = read.data;
      if (parsed.visionSummary) {
        stored.visionSummary = parsed.visionSummary;
        dirty = true;
      }
      if (parsed.milestones.length > 0) {
        const existingTitles = new Set(
          stored.milestones.flatMap((m) => m.items.map((i) => i.title.trim().toLowerCase())),
        );
        const refs = new Map<string, string>();
        const wants = new Map<string, string[]>();
        for (let idx = 0; idx < parsed.milestones.length; idx++) {
          const genMs = parsed.milestones[idx]!;
          const code = genMs.code || `M${idx + 1}`;
          const title = genMs.title || `Milestone ${code}`;
          let targetMs =
            stored.milestones.find((m) => sameTitle(m.title, title)) ??
            stored.milestones.find((m) => m.code === code && !m.own);
          if (!targetMs) {
            targetMs = addMilestone(stored, { code, title, description: genMs.description });
          } else {
            if (genMs.title) targetMs.title = genMs.title;
            if (genMs.description) targetMs.description = genMs.description;
          }
          for (const rawItem of genMs.items) {
            const normTitle = rawItem.title.toLowerCase();
            if (existingTitles.has(normTitle)) continue;
            existingTitles.add(normTitle);
            const inferred = inferPersonaAndCategoryFromText(`${rawItem.title} ${rawItem.description ?? ''}`);
            const persona: AgentPersona = resolvePersona(rawItem.persona ?? inferred.persona);
            const routing = defaultRoutingForPersona(persona, fSettings);
            const id = `item-${randomUUID().slice(0, 8)}`;
            if (rawItem.ref) refs.set(rawItem.ref.toLowerCase(), id);
            if (rawItem.dependsOn) wants.set(id, rawItem.dependsOn);
            targetMs.items.push({
              id,
              milestoneId: targetMs.id,
              title: rawItem.title,
              description: rawItem.description || rawItem.title,
              category: rawItem.category ?? inferred.category,
              persona,
              preferredAgent: routing.preferredAgent,
              preferredModel: routing.preferredModel,
              priority: rawItem.priority ?? inferred.priority,
              status: 'planned',
              ticketId: null,
              ticketKey: null,
              createdAt: new Date().toISOString(),
            });
          }
        }
        for (const [id, names] of wants)
          setNeeds(
            stored,
            id,
            names.flatMap((name) => refs.get(name.toLowerCase()) ?? []),
          );
        dirty = true;
      }
      await rm(agentRoadmapGenPath, { force: true });
    }
  }

  // Normalize any suggestion/item routes that point to a disabled provider or a mismatched cross-provider model
  for (const sug of stored.suggestions ?? []) {
    const configuredRoute = defaultRoutingForPersona(sug.persona, fSettings);
    const agentAllowed = enabledProviders.includes(sug.preferredAgent);
    const nextAgent = agentAllowed ? sug.preferredAgent : configuredRoute.preferredAgent;
    const nextModel = coerceModelForProvider(
      nextAgent,
      agentAllowed ? sug.preferredModel : configuredRoute.preferredModel,
      sug.persona,
    );
    if (sug.preferredAgent !== nextAgent || sug.preferredModel !== nextModel) {
      sug.preferredAgent = nextAgent;
      sug.preferredModel = nextModel;
      dirty = true;
    }
  }
  for (const ms of stored.milestones) {
    for (const item of ms.items) {
      const configuredRoute = defaultRoutingForPersona(item.persona, fSettings);
      const agentAllowed = enabledProviders.includes(item.preferredAgent);
      const nextAgent = agentAllowed ? item.preferredAgent : configuredRoute.preferredAgent;
      const nextModel = coerceModelForProvider(
        nextAgent,
        agentAllowed ? item.preferredModel : configuredRoute.preferredModel,
        item.persona,
      );
      if (item.preferredAgent !== nextAgent || item.preferredModel !== nextModel) {
        item.preferredAgent = nextAgent;
        item.preferredModel = nextModel;
        dirty = true;
      }
    }
  }

  // Check if an AI agent wrote `.emberline/brainstorm-suggestions.json`
  const agentBrainstormPath = path.join(project.path, BRAINSTORM_OUT_REL_PATH);
  const brainstormed = await readAgentFile(project.path, BRAINSTORM_OUT_REL_PATH, BrainstormSuggestionsFile);
  if (brainstormed) {
    planningTakenAt.set(project.id, Date.now());
    const read = brainstormed;
    if (!read.ok) {
      ticketService.noticeProject(
        project.id,
        await keepRejected(project.path, BRAINSTORM_OUT_REL_PATH, read.issue),
      );
    } else {
      const existingSuggestionTitles = new Set([
        ...(stored.decidedIdeas ?? []),
        ...stored.suggestions.map((s) => ideaKey(s.title)),
      ]);
      for (const s of read.data.suggestions) {
        if (existingSuggestionTitles.has(ideaKey(s.title))) continue;
        const persona: AgentPersona = resolvePersona(s.persona ?? 'coder');
        const routing = defaultRoutingForPersona(persona, fSettings);
        const requestedAgent = s.preferredAgent ?? routing.preferredAgent;
        const validAgent = enabledProviders.includes(requestedAgent)
          ? requestedAgent
          : routing.preferredAgent;
        const validModel = pickModelForProvider(
          validAgent,
          s.preferredModel ?? routing.preferredModel,
          persona,
        );
        stored.suggestions.unshift({
          id: `sug-${randomUUID().slice(0, 8)}`,
          title: s.title,
          rationale: s.rationale || 'Suggested by AI Brainstorming Agent.',
          implementationPrompt: s.implementationPrompt || s.rationale || s.title,
          category: s.category ?? categoryForPersona(persona),
          impact: s.impact ?? 'high',
          effort: s.effort ?? 'medium',
          persona,
          preferredAgent: validAgent,
          preferredModel: validModel,
          suggestedMilestoneCode: s.suggestedMilestoneCode ?? '',
        });
        existingSuggestionTitles.add(ideaKey(s.title));
        dirty = true;
      }
      await rm(agentBrainstormPath, { force: true });
    }
  }

  // Sync ticket statuses & auto-import any new tickets created outside the roadmap
  const ticketById = new Map(projectTickets.map((t) => [t.id, t]));
  const linkedTicketIds = new Set<string>(stored.removedTickets);

  for (const ms of stored.milestones) {
    // Strip any accidental brainstorm/roadmap meta-tickets that may have been imported earlier
    const beforeLen = ms.items.length;
    ms.items = ms.items.filter(
      (i) =>
        !i.title.startsWith('[Factory] Brainstorm & Roadmap Expansion') &&
        !i.title.startsWith('[Brainstorm]') &&
        !i.title.startsWith('[Roadmap]'),
    );
    if (ms.items.length !== beforeLen) dirty = true;
    for (const item of ms.items) {
      if (item.ticketId) {
        linkedTicketIds.add(item.ticketId);
        const t = ticketById.get(item.ticketId);
        if (t) {
          if (item.ticketKey !== t.key) {
            item.ticketKey = t.key;
            dirty = true;
          }
          const targetStatus =
            t.status === 'done'
              ? 'done'
              : t.status === 'in_progress' || t.status === 'review'
                ? 'in_progress'
                : item.status === 'done'
                  ? 'planned'
                  : item.status;
          if (item.status !== targetStatus) {
            item.status = targetStatus;
            dirty = true;
          }
        }
      }
    }
  }

  // Import any Kanban tickets not yet represented in the roadmap (excluding brainstorm/roadmap meta-tickets)
  for (const t of projectTickets) {
    if (linkedTicketIds.has(t.id)) continue;
    if (
      t.title.startsWith('[Factory] Brainstorm & Roadmap Expansion') ||
      t.title.startsWith('[Brainstorm]') ||
      t.title.startsWith('[Roadmap]')
    ) {
      continue;
    }
    const ms = milestoneForTask(project, stored, t.persona);
    const routing = defaultRoutingForPersona(t.persona, fSettings);
    const routeTagMatch = ROUTE_TAG.exec(t.body ?? '');
    const taggedAgent = AgentId.safeParse(routeTagMatch?.[1]?.toLowerCase()).data;
    ms.items.push({
      id: `item-${t.id.slice(0, 8)}`,
      milestoneId: ms.id,
      title: t.title,
      description: t.body || t.title,
      category: categoryForPersona(t.persona),
      persona: t.persona,
      preferredAgent: taggedAgent ?? routing.preferredAgent,
      // A tag naming a model the agent lacks is coerced, like every other agent-written route.
      preferredModel: coerceModelForProvider(
        taggedAgent ?? routing.preferredAgent,
        // A tag naming an agent that is gone (Gemini CLI) says nothing about the model either.
        (taggedAgent && routeTagMatch?.[2]) || routing.preferredModel,
        t.persona,
      ),
      priority: t.priority,
      status:
        t.status === 'done'
          ? 'done'
          : t.status === 'in_progress' || t.status === 'review'
            ? 'in_progress'
            : 'planned',
      ticketId: t.id,
      ticketKey: t.key,
      createdAt: t.createdAt,
    });
    dirty = true;
  }

  // The ready-made milestones of older versions go once nothing is in them, and so does the rest group.
  const kept = stored.milestones.filter(
    (m) => m.items.length > 0 || (m.id !== OTHER_TASKS_MILESTONE && !isReadyMade(project, m)),
  );
  if (kept.length !== stored.milestones.length) {
    stored.milestones = kept;
    dirty = true;
  }

  // Update each milestone's derived status
  for (const ms of stored.milestones) {
    let nextMsStatus: RoadmapMilestone['status'] = 'planned';
    if (ms.items.length === 0) {
      nextMsStatus = 'planned';
    } else if (ms.items.every((i) => i.status === 'done')) {
      nextMsStatus = 'completed';
    } else if (ms.items.some((i) => i.status === 'in_progress' || i.status === 'done')) {
      nextMsStatus = 'active';
    }
    if (ms.status !== nextMsStatus) {
      ms.status = nextMsStatus;
      dirty = true;
    }
  }

  if (!stored.visionSummary) {
    stored.visionSummary = extractVisionFromBlueprint(project, blueprint.content);
    dirty = true;
  }

  if (dirty) {
    await saveRoadmapFile(project, stored);
  }
  return stored;
}

const isLink = async (file: string) => (await lstat(file).catch(() => null))?.isSymbolicLink() ?? false;

async function saveRoadmapFile(project: Project, data: StoredRoadmapFile): Promise<void> {
  data.updatedAt = new Date().toISOString();
  await writeProjectText(project.path, ROADMAP_REL_PATH, JSON.stringify(data, null, 2));
}

function toRoadmapState(project: Project, stored: StoredRoadmapFile): ProjectRoadmapState {
  const allItems = stored.milestones.flatMap((m) => m.items);
  const totalItems = allItems.length;
  const completedItems = allItems.filter((i) => i.status === 'done').length;
  const completionPercent = totalItems > 0 ? Math.round((completedItems / totalItems) * 100) : 0;

  return {
    projectId: project.id,
    visionSummary: stored.visionSummary ?? project.description ?? '',
    totalItems,
    completedItems,
    completionPercent,
    // The tasks without a milestone come last.
    milestones: [
      ...stored.milestones.filter((m) => m.id !== OTHER_TASKS_MILESTONE),
      ...stored.milestones.filter((m) => m.id === OTHER_TASKS_MILESTONE && m.items.length > 0),
    ],
    suggestions: stored.suggestions ?? [],
    updatedAt: stored.updatedAt,
  };
}

async function getProjectRoadmapUnlocked(
  project: Project,
  ticketService: TicketService,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  return toRoadmapState(project, stored);
}

/**
 * The plan or the ideas a run wrote in its own folder go where the Plan page reads them. Those of a run
 * before it that nobody looked at yet are taken into the plan first, so neither takes the other's place.
 * Says whether anything of the run, started at `since`, is there.
 */
async function bringPlanningFilesUnlocked(
  project: Project,
  worktreePath: string,
  ticketService: TicketService,
  since: number,
): Promise<boolean> {
  let found = (planningTakenAt.get(project.id) ?? 0) >= since;
  for (const file of PLANNING_OUT_REL_PATHS) {
    const waiting = existsSync(path.join(project.path, file));
    found ||= waiting;
    const written = await readProjectText(worktreePath, file);
    if (written === null) continue;
    found = true;
    if (waiting) await readOrInitRoadmapFile(project, ticketService);
    await writeProjectText(project.path, file, written);
  }
  return found;
}

async function addRoadmapMilestoneUnlocked(
  project: Project,
  ticketService: TicketService,
  input: CreateMilestoneBody,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  addMilestone(stored, {
    code: input.code?.trim(),
    title: input.title.trim(),
    description: input.description?.trim(),
    own: true,
  });
  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function updateRoadmapMilestoneUnlocked(
  project: Project,
  ticketService: TicketService,
  milestoneId: string,
  input: UpdateMilestoneBody,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const ms = stored.milestones.find((m) => m.id === milestoneId && m.id !== OTHER_TASKS_MILESTONE);
  if (!ms) throw new Error('Milestone not found');
  ms.title = input.title.trim();
  // A person named it: neither a new plan nor an agent names it again.
  ms.own = true;
  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function deleteRoadmapMilestoneUnlocked(
  project: Project,
  ticketService: TicketService,
  milestoneId: string,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const idx = stored.milestones.findIndex((m) => m.id === milestoneId || m.code === milestoneId);
  if (idx === -1) {
    throw new Error('Milestone not found');
  }
  const [removed] = stored.milestones.splice(idx, 1);
  if (removed && removed.items.length > 0) {
    const fallbackMs = stored.milestones[Math.max(0, idx - 1)] ?? otherTasks(stored);
    for (const item of removed.items) {
      item.milestoneId = fallbackMs.id;
      fallbackMs.items.push(item);
    }
  }
  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function addRoadmapItemUnlocked(
  project: Project,
  ticketService: TicketService,
  input: CreateRoadmapItemBody,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const inferred = inferPersonaAndCategoryFromText(`${input.title} ${input.description ?? ''}`);
  const persona: AgentPersona = resolvePersona(input.persona ?? inferred.persona);
  const category: RoadmapCategory = input.category ?? inferred.category;
  const priority = input.priority ?? inferred.priority;

  const targetMs =
    stored.milestones.find((m) => m.id === input.milestoneId || m.code === input.milestoneId) ??
    milestoneForTask(project, stored, persona);

  const fSettings = ticketService.factorySettings();
  const routing = defaultRoutingForPersona(persona, fSettings);
  const chosenAgent = input.preferredAgent ?? routing.preferredAgent;
  const chosenModel =
    input.preferredModel && input.preferredModel !== 'auto'
      ? coerceModelForProvider(chosenAgent, input.preferredModel, persona)
      : chosenAgent === routing.preferredAgent
        ? routing.preferredModel
        : pickModelForProvider(chosenAgent, routing.preferredModel, persona);
  const cleanTitle = input.title.trim();
  const autoDescription =
    input.description?.trim() ||
    `Read PROJECT.md and implement "${cleanTitle}" in ${project.name}. Ensure clean module boundaries and verify the project's build/test gate passes.`;

  const newItem: RoadmapItem & { routeCustomized?: boolean } = {
    id: `item-${randomUUID().slice(0, 8)}`,
    milestoneId: targetMs.id,
    title: cleanTitle,
    description: autoDescription,
    category,
    persona,
    preferredAgent: chosenAgent,
    preferredModel: chosenModel,
    priority,
    status: input.status ?? 'planned',
    ticketId: null,
    ticketKey: null,
    createdAt: new Date().toISOString(),
    routeCustomized: Boolean(input.preferredAgent || input.preferredModel),
  };

  targetMs.items.push(newItem);
  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function autoGenerateProjectRoadmapUnlocked(
  project: Project,
  ticketService: TicketService,
  input: AutoGenerateRoadmapBody,
): Promise<AutoGenerateRoadmapResponse> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const blueprint = await readProjectBlueprint(project);
  const fSettings = ticketService.factorySettings();
  const files = await listWorkspaceFilesFlat(project.path).catch(() => []);
  const fileNamesLower = files.map((f) => f.path.toLowerCase()).join(' ');

  if (input.mode === 'agent') {
    const focusClause = input.instructions?.trim()
      ? `User focus / instructions: "${input.instructions.trim()}".`
      : `Design a structured, project-specific 4-milestone roadmap (M1..M4) for **${project.name}**.`;
    const prompt = [
      `[Roadmap] Auto-Generate Structured Milestones & Roadmap for **${project.name}**:`,
      focusClause,
      `1. Read \`PROJECT.md\` and inspect the files in \`${project.path}\`.`,
      `2. Write a comprehensive, project-tailored roadmap JSON file to \`${ROADMAP_GEN_OUT_REL_PATH}\` in your working folder with the exact structure:`,
      `{"visionSummary": "1-2 sentence executive summary of ${project.name}", "milestones": [{"code": "M1", "title": "...", "description": "...", "items": [{"ref": "short-name", "dependsOn": ["ref of an item that must be done first"], "title": "...", "description": "Detailed implementation spec", "persona": "${personaChoices()}", "category": "architecture|feature|ui_ux|performance|qa_security", "priority": 2}]}]}`,
      `3. Include 4 clear milestones (M1..M4) with 2-4 concrete, non-duplicate tasks per milestone tailored strictly to **${project.name}**. Do NOT modify application source files in this run.`,
      '4. Give every item a unique `ref`, and name in `dependsOn` only the items it cannot be built without; leave it out for the rest, which can then be built at the same time.',
    ].join('\n');

    const agentRun = await ticketService.startBrainstormRun(project.id, {
      prompt,
      persona: 'architect',
    });

    return {
      roadmap: toRoadmapState(project, stored),
      agentRun,
    };
  }

  // Instant mode: refresh milestone definitions + extract PROJECT.md checklists + synthesize domain tasks
  const defs = buildDomainMilestones(project, blueprint.content, fileNamesLower);
  // Codes of the ready-made milestones, which ideas and tasks below name, to the ones in this plan.
  const byCode = new Map<string, StoredMilestone>();
  for (const def of defs) {
    let ms = stored.milestones.find((m) => m.code === def.code && isReadyMade(project, m));
    if (!ms) ms = addMilestone(stored, def);
    ms.title = def.title;
    ms.description = def.description;
    byCode.set(def.code, ms);
  }

  const existingTitles = new Set(
    stored.milestones.flatMap((m) => m.items.map((i) => i.title.trim().toLowerCase())),
  );

  // 1. The checklists of PROJECT.md
  addChecklists(project, stored, blueprint.content, existingTitles, fSettings);

  // 2. Synthesize domain-specific roadmap items and place them directly into their target milestones
  const synthesized = await synthesizeBrainstormSuggestions(
    project,
    blueprint.content,
    existingTitles,
    input.instructions ?? '',
    new Set(),
    fSettings,
  );
  for (const sug of synthesized) {
    if (existingTitles.has(sug.title.toLowerCase())) continue;
    existingTitles.add(sug.title.toLowerCase());
    const targetMs = byCode.get(sug.suggestedMilestoneCode) ?? milestoneForTask(project, stored, sug.persona);
    targetMs.items.push({
      id: `item-${randomUUID().slice(0, 8)}`,
      milestoneId: targetMs.id,
      title: sug.title,
      description: `${sug.rationale}\n\n---\nImplementation Spec:\n${sug.implementationPrompt}`,
      category: sug.category,
      persona: sug.persona,
      preferredAgent: sug.preferredAgent,
      preferredModel: sug.preferredModel,
      priority: sug.impact === 'high' ? 3 : 2,
      status: 'planned',
      ticketId: null,
      ticketKey: null,
      createdAt: new Date().toISOString(),
    });
  }

  await saveRoadmapFile(project, stored);
  const refreshed = await readOrInitRoadmapFile(project, ticketService);
  return {
    roadmap: toRoadmapState(project, refreshed),
    agentRun: null,
  };
}

async function updateRoadmapItemUnlocked(
  project: Project,
  ticketService: TicketService,
  itemId: string,
  patch: UpdateRoadmapItemBody,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);

  // 1. Check if itemId refers to a Brainstorm Suggestion (`sug-*`) so users can customize routes on suggestions too!
  const sug = stored.suggestions.find((s) => s.id === itemId) as
    (BrainstormSuggestion & { routeCustomized?: boolean }) | undefined;
  if (sug) {
    if (patch.title !== undefined) sug.title = patch.title.trim();
    if (patch.description !== undefined) sug.rationale = patch.description.trim();
    if (patch.category !== undefined) sug.category = patch.category;
    if (patch.persona !== undefined) sug.persona = patch.persona;
    if (patch.preferredAgent !== undefined) {
      sug.preferredAgent = patch.preferredAgent;
      sug.routeCustomized = true;
    }
    if (patch.preferredModel !== undefined) {
      sug.preferredModel = patch.preferredModel;
      sug.routeCustomized = true;
    }
    sug.preferredModel = coerceModelForProvider(sug.preferredAgent, sug.preferredModel, sug.persona);
    if (patch.milestoneId !== undefined) {
      sug.suggestedMilestoneCode = patch.milestoneId;
    }
    await saveRoadmapFile(project, stored);
    return toRoadmapState(project, stored);
  }

  // 2. Otherwise update a Milestone RoadmapItem (`item-*`)
  let found: (RoadmapItem & { routeCustomized?: boolean }) | undefined;
  let sourceMs: RoadmapMilestone | undefined;

  for (const ms of stored.milestones) {
    const idx = ms.items.findIndex((i) => i.id === itemId);
    if (idx !== -1) {
      found = ms.items[idx] as RoadmapItem & { routeCustomized?: boolean };
      sourceMs = ms;
      break;
    }
  }
  if (!found || !sourceMs) {
    throw new Error('Roadmap item not found');
  }
  const destMs = stored.milestones.find((m) => m.id === patch.milestoneId || m.code === patch.milestoneId);
  if (patch.milestoneId !== undefined && !destMs) throw new Error('Milestone not found');
  const ticket = found.ticketId ? ticketService.find(found.ticketId) : undefined;
  if (patch.status === 'done' && ticket && ticket.status !== 'done')
    ticketService.refuseUnmergedDone(ticket, patch.withoutMerging);

  if (patch.title !== undefined) found.title = patch.title.trim();
  if (patch.description !== undefined) found.description = patch.description.trim();
  if (patch.category !== undefined) found.category = patch.category;
  if (patch.persona !== undefined) {
    found.persona = patch.persona;
    // The agent and model go with the persona, unless a person chose them.
    if (!found.routeCustomized)
      Object.assign(found, defaultRoutingForPersona(found.persona, ticketService.factorySettings()));
  }
  if (patch.preferredAgent !== undefined) {
    found.preferredAgent = patch.preferredAgent;
    found.routeCustomized = true;
  }
  if (patch.preferredModel !== undefined) {
    found.preferredModel = patch.preferredModel;
    found.routeCustomized = true;
  }
  found.preferredModel = coerceModelForProvider(found.preferredAgent, found.preferredModel, found.persona);
  if (patch.priority !== undefined) found.priority = patch.priority;
  if (patch.dependsOn !== undefined) setNeeds(stored, itemId, patch.dependsOn);

  // Sync updated route or persona to the linked Kanban ticket if one exists
  if (
    found.ticketId &&
    (patch.preferredAgent !== undefined || patch.preferredModel !== undefined || patch.persona !== undefined)
  ) {
    try {
      const existingTicket = ticketService.get(found.ticketId);
      const cleanBody = existingTicket.body.replace(new RegExp(`\\n*${ROUTE_TAG.source}`, 'gi'), '').trim();
      const updatedBody =
        `${cleanBody}\n\n[Preferred Agent: ${found.preferredAgent} · Model: ${found.preferredModel}]`.trim();
      ticketService.update(found.ticketId, {
        persona: found.persona,
        body: updatedBody,
      });
    } catch {
      // Ignore if ticket was deleted
    }
  }

  if (patch.status !== undefined) {
    found.status = patch.status;
    if (ticket && patch.status === 'done') ticketService.update(ticket.id, { status: 'done' });
    if (ticket && patch.status === 'planned') ticketService.update(ticket.id, { status: 'ready' });
  }

  if (destMs && destMs !== sourceMs) {
    sourceMs.items = sourceMs.items.filter((i) => i.id !== itemId);
    found.milestoneId = destMs.id;
    destMs.items.push(found);
  }

  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function deleteRoadmapItemUnlocked(
  project: Project,
  ticketService: TicketService,
  itemId: string,
): Promise<ProjectRoadmapState> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  if (itemId === '__all_suggestions__') {
    decideIdeas(stored, stored.suggestions);
    stored.suggestions = [];
    await saveRoadmapFile(project, stored);
    return toRoadmapState(project, stored);
  }
  for (const ms of stored.milestones) {
    const removed = ms.items.find((i) => i.id === itemId);
    if (!removed) continue;
    ms.items = ms.items.filter((i) => i !== removed);
    for (const item of stored.milestones.flatMap((m) => m.items))
      if (item.dependsOn) item.dependsOn = item.dependsOn.filter((id) => id !== itemId);
    if (removed.ticketId) {
      const onBoard = new Set(ticketService.list(project.id).map((t) => t.id));
      const ids = [...(stored.removedTickets ?? []), removed.ticketId];
      stored.removedTickets = ids.filter((id) => onBoard.has(id));
    }
  }
  // Also allow dismissing a suggestion by ID
  decideIdeas(
    stored,
    stored.suggestions.filter((s) => s.id === itemId),
  );
  stored.suggestions = stored.suggestions.filter((s) => s.id !== itemId);
  await saveRoadmapFile(project, stored);
  return toRoadmapState(project, stored);
}

async function runProjectBrainstormUnlocked(
  project: Project,
  ticketService: TicketService,
  input: BrainstormRequestBody,
): Promise<BrainstormResponse> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const blueprint = await readProjectBlueprint(project);
  const fSettings = ticketService.factorySettings();

  let agentRun = null;
  if (input.mode === 'agent') {
    // Do NOT pre-fill static templates when launching the AI Brainstorming Agent!
    // The agent will inspect PROJECT.md + repository files and write `.emberline/brainstorm-suggestions.json`.
    const existingItemTitles = stored.milestones
      .flatMap((m) => m.items.map((i) => `- ${i.title}`))
      .slice(0, 30)
      .join('\n');
    const named = stored.milestones.filter((m) => m.id !== OTHER_TASKS_MILESTONE);
    const milestoneCodes = named.map((m) => m.code).join('|');
    const focusClause = input.focus?.trim()
      ? `Focus specifically on: "${input.focus.trim()}".`
      : `Analyze what features, architectural improvements, UI/UX enhancements, or QA checks would be most valuable next for **${project.name}**.`;
    const prompt = [
      `Brainstorm & Roadmap Ideation for **${project.name}** (Read-Only Analysis + JSON Output):`,
      `${focusClause}`,
      `1. Read \`PROJECT.md\` and inspect the actual files in \`${project.path}\` to understand this specific project's domain, tech stack, and current implementation.`,
      existingItemTitles
        ? `2. Avoid duplicating already completed/planned roadmap items:\n${existingItemTitles}`
        : `2. Propose new, non-duplicate ideas tailored strictly to this project.`,
      `3. Write 4 to 6 concrete, project-specific suggestions to \`${project.path}/.emberline/brainstorm-suggestions.json\` with the exact JSON format:`,
      `{"suggestions": [{"title": "...", "rationale": "Why this improves ${project.name}", "implementationPrompt": "Detailed instructions for the specialist agent", "category": "feature|ui_ux|architecture|performance|qa_security", "impact": "high|medium", "effort": "small|medium|large", "persona": "${personaChoices()}", "preferredAgent": "claude", "preferredModel": "fable|opus|sonnet"${milestoneCodes ? `, "suggestedMilestoneCode": "${milestoneCodes}"` : ''}}]}`,
      ...(named.length > 0
        ? [`   The milestones: ${named.map((m) => `${m.code} is "${m.title}"`).join(', ')}.`]
        : []),
      `4. IMPORTANT: Every suggestion MUST be 100% relevant to **${project.name}**. Do NOT modify source files or create \`.emberline/new-tickets.json\`—only write \`${BRAINSTORM_OUT_REL_PATH}\` in your working folder.`,
    ].join('\n');

    agentRun = await ticketService.startBrainstormRun(project.id, {
      prompt,
      persona: input.leadPersona ?? 'product_owner',
    });
  } else {
    const existingTitles = new Set(
      stored.milestones.flatMap((m) => m.items.map((i) => i.title.toLowerCase())),
    );
    const currentSuggestionTitles = new Set(stored.suggestions.map((s) => s.title.toLowerCase()));

    const freshSuggestions = await synthesizeBrainstormSuggestions(
      project,
      blueprint.content,
      existingTitles,
      input.focus ?? '',
      currentSuggestionTitles,
      fSettings,
    );

    const seen = new Set<string>();
    const merged: BrainstormSuggestion[] = [];
    // The ready-made ideas name ready-made milestones; a person's own M2 is not the one they mean.
    for (const s of freshSuggestions) {
      const meant = stored.milestones.find((m) => m.code === s.suggestedMilestoneCode);
      if (!meant || !isReadyMade(project, meant)) s.suggestedMilestoneCode = '';
    }
    for (const s of [...freshSuggestions.slice(0, 8), ...stored.suggestions]) {
      const key = s.title.toLowerCase();
      if (seen.has(key) || existingTitles.has(key)) continue;
      seen.add(key);
      merged.push(s);
    }
    // Those that were there stay: a person or an agent they paid for may have put them there.
    stored.suggestions = merged;
    await saveRoadmapFile(project, stored);
  }

  return {
    roadmap: toRoadmapState(project, stored),
    agentRun,
  };
}

async function dispatchRoadmapItemsUnlocked(
  project: Project,
  ticketService: TicketService,
  input: DispatchRoadmapItemsBody,
): Promise<DispatchRoadmapItemsResponse> {
  const stored = await readOrInitRoadmapFile(project, ticketService);
  const itemIdsToDispatch = new Set(input.itemIds ?? []);
  const suggestionIds = new Set(input.suggestionIds ?? []);

  // 1. If suggestions were selected, promote them into their suggested (or target) milestone first
  if (suggestionIds.size > 0) {
    const remainingSuggestions: BrainstormSuggestion[] = [];
    for (const sug of stored.suggestions) {
      if (!suggestionIds.has(sug.id)) {
        remainingSuggestions.push(sug);
        continue;
      }
      const targetMs =
        (input.targetMilestoneId
          ? stored.milestones.find(
              (m) => m.id === input.targetMilestoneId || m.code === input.targetMilestoneId,
            )
          : undefined) ??
        stored.milestones.find((m) => m.code === sug.suggestedMilestoneCode) ??
        milestoneForTask(project, stored, sug.persona);

      const newItemId = `item-${randomUUID().slice(0, 8)}`;
      targetMs.items.push({
        id: newItemId,
        milestoneId: targetMs.id,
        title: sug.title,
        description: `${sug.rationale}\n\n---\nImplementation Spec:\n${sug.implementationPrompt}`,
        category: sug.category,
        persona: sug.persona,
        preferredAgent: sug.preferredAgent,
        preferredModel: sug.preferredModel,
        priority: sug.impact === 'high' ? 3 : sug.impact === 'medium' ? 2 : 1,
        status: 'planned',
        ticketId: null,
        ticketKey: null,
        createdAt: new Date().toISOString(),
      });
      itemIdsToDispatch.add(newItemId);
    }
    decideIdeas(
      stored,
      stored.suggestions.filter((s) => suggestionIds.has(s.id)),
    );
    stored.suggestions = remainingSuggestions;
  }

  // 2. Create Kanban tickets for all selected roadmap items that don't have a ticket yet
  const createdTickets: Ticket[] = [];
  const ticketIds: string[] = [];
  for (const ms of stored.milestones) {
    for (const item of ms.items) {
      if (!itemIdsToDispatch.has(item.id)) continue;
      const existing = item.ticketId ? ticketService.find(item.ticketId) : undefined;
      if (existing) {
        // Ensure existing ticket is at least 'ready' if it was in 'backlog'
        if (existing.status === 'backlog') {
          ticketService.update(existing.id, { status: 'ready' });
        }
        if (input.autoStart && existing.startAt) ticketService.update(existing.id, { startAt: null });
        ticketIds.push(existing.id);
        continue;
      }
      // No ticket yet, or it was deleted from the board: create a fresh one below.
      const routeTag = `[Preferred Agent: ${item.preferredAgent} · Model: ${item.preferredModel}]`;
      const ticket = ticketService.create(project.id, {
        title: item.title,
        body: `${item.description}\n\n${routeTag}`,
        status: 'ready',
        priority: item.priority,
        persona: item.persona,
      });
      item.ticketId = ticket.id;
      item.ticketKey = ticket.key;
      item.status = 'planned';
      createdTickets.push(ticket);
      ticketIds.push(ticket.id);
    }
  }

  orderTasks(stored, ticketService, new Set(createdTickets.map((ticket) => ticket.id)));
  await saveRoadmapFile(project, stored);

  // 3. Start these tickets when asked to, and only these: the project's other tasks were not chosen.
  let startedRun = null;
  if (input.autoStart && ticketIds.length > 0) {
    await ticketService.startTogether(project.id, ticketIds);
    startedRun = ticketIds.map((id) => ticketService.newestRun(id)).find(Boolean) ?? null;
  }

  const finalStored = await readOrInitRoadmapFile(project, ticketService);
  return {
    roadmap: toRoadmapState(project, finalStored),
    createdTickets,
    startedRun,
  };
}

export const getProjectRoadmap = lockedByProject(getProjectRoadmapUnlocked);
export const bringPlanningFiles = lockedByProject(bringPlanningFilesUnlocked);
export const addRoadmapMilestone = lockedByProject(addRoadmapMilestoneUnlocked);
export const updateRoadmapMilestone = lockedByProject(updateRoadmapMilestoneUnlocked);
export const deleteRoadmapMilestone = lockedByProject(deleteRoadmapMilestoneUnlocked);
export const addRoadmapItem = lockedByProject(addRoadmapItemUnlocked);
export const autoGenerateProjectRoadmap = lockedByProject(autoGenerateProjectRoadmapUnlocked);
export const updateRoadmapItem = lockedByProject(updateRoadmapItemUnlocked);
export const deleteRoadmapItem = lockedByProject(deleteRoadmapItemUnlocked);
export const runProjectBrainstorm = lockedByProject(runProjectBrainstormUnlocked);
export const dispatchRoadmapItems = lockedByProject(dispatchRoadmapItemsUnlocked);
