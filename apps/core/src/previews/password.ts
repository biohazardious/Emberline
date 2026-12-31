/**
 * The password in front of the previews, off until a person sets one. The runner's ptyd then holds the
 * published ports and asks for it (`apps/ptyd/src/preview-gate.ts`), and the apps listen elsewhere. So a
 * preview that runs has to stop when the password is turned on or off, and is started again after that.
 */
import { randomBytes, scrypt } from 'node:crypto';
import {
  type PreviewGateSettings,
  type PreviewPasswordStatus,
  SetPreviewPasswordBody,
} from '@emberline/protocol';
import type { FastifyRequest } from 'fastify';
import { normalizeIp } from '../auth/sessions.js';
import type { CoreConfig, PortRange } from '../config.js';
import { deleteSetting, getSetting, setSetting, type Db } from '../db/index.js';
import { engineHostName } from '../docker/compose.js';
import { badRequest, conflict, HttpError, unavailable } from '../errors.js';
import { speakerOf } from '../i18n.js';
import { KeyedMutex } from '../keyed-mutex.js';
import type { PtydBridge } from '../ptyd-bridge.js';

export const PREVIEW_PASSWORD_KEY = 'preview_password';
const KEY = PREVIEW_PASSWORD_KEY;
/** The app listens this much higher than the port a browser opens. Nothing outside the containers gets there. */
const OFFSET = 10_000;
const WELCOME_EVERY_MS = 10 * 60_000;

interface Stored {
  salt: string;
  /** What scrypt made of it, as {@link PreviewGateSettings.key}. */
  key: string;
}

type Ports = CoreConfig['previewPorts'];

export const previewsHavePassword = (db: Db): boolean => getSetting<Stored>(db, KEY) !== undefined;

/** Where the app of a preview listens whose address has this port. */
export const appPort = (db: Db, port: number): number => (previewsHavePassword(db) ? port + OFFSET : port);

/** The address' port of an app that listens there; null when a browser cannot open it. */
export function openPort(db: Db, ports: Ports, listens: number): number | null {
  const port = previewsHavePassword(db) ? listens - OFFSET : listens;
  const { first, last } = previewRange(db, ports, 'compose');
  return port >= first && port <= last ? port : null;
}

/** The ports a preview's address may have. With a password all are the runner's, which asks for it. */
export const previewRange = (db: Db, ports: Ports, kind: 'compose' | 'command'): PortRange =>
  kind === 'compose' && !previewsHavePassword(db) ? ports.docker : ports.runner;

/** What the runner is told; null: no password. */
export function previewGateSettings(
  db: Db,
  config: Pick<CoreConfig, 'previewPorts' | 'dockerHost'>,
): PreviewGateSettings | null {
  const stored = getSetting<Stored>(db, KEY);
  if (!stored) return null;
  const { say, locale } = speakerOf(db);
  return {
    ...config.previewPorts.runner,
    offset: OFFSET,
    engineHost: config.dockerHost ? engineHostName(config.dockerHost) : null,
    ...stored,
    language: locale ?? 'en',
    texts: {
      title: say('Preview'),
      ask: say('Password for previews'),
      open: say('Open'),
      wrong: say('This password is not right.'),
      busy: say('Too many tries at once. Wait a moment and try again.'),
      framed: say('This preview asks for the password. Open it in a tab of its own.'),
      nothing: say('No preview runs here.'),
    },
  };
}

/** Refuses a start while the ports could not be guarded. */
export function assertPreviewsGuarded(db: Db, ptyd: PtydBridge): void {
  if (previewsHavePassword(db) && ptyd.openPreviewPorts === null)
    throw unavailable(
      'previews_not_guarded',
      'The runner does not ask for the password for previews yet, so no preview starts. Try again in a moment, and update the runner if this stays.',
    );
}

/** Ports without the password: another program was there first. */
export const unguardedPorts = (db: Db, ptyd: PtydBridge): readonly number[] =>
  previewsHavePassword(db) ? (ptyd.openPreviewPorts ?? []) : [];

export interface PreviewPasswordDeps {
  db: Db;
  config: Pick<CoreConfig, 'previewPorts'>;
  ptyd: PtydBridge;
  /** Stops every preview, of runs and of main; answers how many could not be stopped. */
  stopPreviews: () => Promise<number>;
}

export class PreviewPassword {
  private readonly changing = new KeyedMutex();
  /** When each signed-in address was named to the runner last. */
  private readonly welcomed = new Map<string, number>();
  private readonly onStatus = () => this.welcomed.clear();

  constructor(private readonly deps: PreviewPasswordDeps) {
    deps.ptyd.on('status', this.onStatus);
  }

  close(): void {
    this.deps.ptyd.off('status', this.onStatus);
  }

  /** Asks the runner again, for another program may have left its port. */
  async status(): Promise<PreviewPasswordStatus> {
    const { db, ptyd } = this.deps;
    const on = previewsHavePassword(db);
    if (on) await this.changing.run('gate', () => ptyd.sendPreviewGate());
    return { on, guarded: on && ptyd.openPreviewPorts !== null, openPorts: [...unguardedPorts(db, ptyd)] };
  }

  async set(input: unknown): Promise<PreviewPasswordStatus> {
    const body = SetPreviewPasswordBody.safeParse(input);
    if (!body.success) throw badRequest(body.error.issues.map((i) => i.message).join('; '));
    const { password } = body.data;
    const { db, ptyd, config } = this.deps;
    if (password !== null && config.previewPorts.runner.last + OFFSET > 65_535)
      throw conflict('The preview ports are too high for a password. Choose a range below 55536.');
    const next = password === null ? null : await hashed(password);
    let running = 0;
    await this.changing.run('gate', async () => {
      const before = previewsHavePassword(db);
      if (next) setSetting(db, KEY, next);
      else deleteSetting(db, KEY);
      this.welcomed.clear();
      // Those that run listen on the wrong port now. The password must not wait for them to come up.
      if (before !== (next !== null)) running = await this.deps.stopPreviews();
      await ptyd.sendPreviewGate();
    });
    if (running > 0)
      throw new HttpError(
        502,
        'previews_not_stopped',
        'This is saved, but not every preview could be stopped, and one that still runs has no password. Stop it on the Docker page.',
      );
    return this.status();
  }

  /** A signed-in person came from here: their previews open without the password. */
  welcome(request: FastifyRequest): void {
    if (!previewsHavePassword(this.deps.db)) return;
    const address = normalizeIp(request.ip);
    // Behind a web server that Emberline does not know, every visitor has its address.
    if (request.headers['x-forwarded-for'] && address === normalizeIp(request.raw.socket.remoteAddress))
      return;
    const now = Date.now();
    if (now - (this.welcomed.get(address) ?? 0) < WELCOME_EVERY_MS) return;
    if (this.welcomed.size > 1_000) this.welcomed.clear();
    this.welcomed.set(address, now);
    this.deps.ptyd.allowPreviews(address);
  }
}

function hashed(password: string): Promise<Stored> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, (error, key) =>
      error ? reject(error) : resolve({ salt: salt.toString('base64'), key: key.toString('base64') }),
    ),
  );
}
