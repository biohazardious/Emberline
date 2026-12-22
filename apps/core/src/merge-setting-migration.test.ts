import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../drizzle/0033_merge_when_checks_pass.sql', import.meta.url), 'utf8');

describe('migration 0033: one switch for merging', () => {
  let dir: string;
  let db: Database.Database;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'emberline-0033-'));
    db = new Database(join(dir, 'db.sqlite'));
    db.exec('CREATE TABLE settings (key text primary key, value text not null)');
    db.exec('CREATE TABLE project_settings (project_id text primary key, settings text not null)');
  });
  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const migrate = () => {
    for (const statement of sql.split('--> statement-breakpoint')) db.exec(statement);
  };
  const global = (value: object) => {
    db.prepare('INSERT INTO settings VALUES (?, ?)').run('factory.settings', JSON.stringify(value));
    migrate();
    return JSON.parse((db.prepare('SELECT value FROM settings').get() as { value: string }).value) as unknown;
  };

  it.each([
    [{ autoSyncToMain: false, autoMoveToDone: true, theme: 'dark' }, false],
    [{ autoSyncToMain: true, autoMoveToDone: false, theme: 'dark' }, true],
    [{ theme: 'dark' }, true],
  ])('%o becomes %s, and nothing else changes', (before, after) => {
    expect(global(before)).toEqual({ theme: 'dark', mergeWhenChecksPass: after });
  });

  it("keeps a project's own choice, and adds none where it had none", () => {
    const put = db.prepare('INSERT INTO project_settings VALUES (?, ?)');
    put.run('own', JSON.stringify({ gates: { autoSyncToMain: false, antiSlopGate: true } }));
    put.run('none', JSON.stringify({ gates: { antiSlopGate: true } }));
    put.run('empty', '{}');
    migrate();
    const rows = db.prepare('SELECT * FROM project_settings').all() as {
      project_id: string;
      settings: string;
    }[];
    expect(Object.fromEntries(rows.map((r) => [r.project_id, JSON.parse(r.settings) as unknown]))).toEqual({
      own: { gates: { antiSlopGate: true, mergeWhenChecksPass: false } },
      none: { gates: { antiSlopGate: true } },
      empty: {},
    });
  });
});
