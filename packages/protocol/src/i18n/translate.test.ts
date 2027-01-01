import { describe, expect, it } from 'vitest';
import tr from './tr.js';
import { type Catalog, fillIn, lookUp, messageTranslator } from './translate.js';

describe('lookUp and fillIn', () => {
  it('keep the English text a catalog lacks', () => {
    expect(fillIn(lookUp({}, 'tr', 'Saved {key}'), { key: 'T-1' })).toBe('Saved T-1');
  });

  it('leave braces alone that name no value', () => {
    expect(fillIn('{a} {b}', { a: 1 })).toBe('1 {b}');
  });

  it('choose the plural form by the value the entry names', () => {
    const catalog: Catalog = { '{n} files': { by: 'n', one: '{n} file!', other: '{n} files!' } };
    expect(lookUp(catalog, 'en', '{n} files', { n: 1 })).toBe('{n} file!');
    expect(lookUp(catalog, 'en', '{n} files', { n: 2 })).toBe('{n} files!');
  });
});

describe('messageTranslator', () => {
  const catalog: Catalog = {
    'no such run': 'yok',
    'Skipped {name}: {reason}': '{name} atlandı: {reason}',
    'Skipped {name}: no key saved': '{name} atlandı: anahtar yok',
    'It stopped.': 'Durdu.',
    'Try again in {n} s.': '{n} sn sonra deneyin.',
  };
  const say = messageTranslator(catalog, 'tr');

  it('translates a message whose values are filled in already', () => {
    expect(say('Skipped Codex: out of slots')).toBe('Codex atlandı: out of slots');
  });

  it('prefers the text with the most fixed words', () => {
    expect(say('Skipped Codex: no key saved')).toBe('Codex atlandı: anahtar yok');
  });

  it('translates a value that is a message itself, and no other value', () => {
    expect(say('Skipped no such run: no such run')).toBe('no such run atlandı: yok');
  });

  it('translates several sentences and lines when it knows all of them', () => {
    expect(say('It stopped. Try again in 5 s.')).toBe('Durdu. 5 sn sonra deneyin.');
    expect(say('no such run\nIt stopped. Try again in 5 s.')).toBe('yok\nDurdu. 5 sn sonra deneyin.');
    expect(say('It stopped. Nobody knows why.')).toBe('It stopped. Nobody knows why.');
  });

  it('knows messages of core in Turkish', () => {
    const turkish = messageTranslator(tr, 'tr');
    expect(turkish('no such run')).toBe('böyle bir çalıştırma yok');
    expect(turkish('an agent is still working on DEM-4; stop its run first')).toBe(
      'bir ajan hâlâ DEM-4 üzerinde çalışıyor; önce çalıştırmasını durdurun',
    );
  });

  it('reads what a message is about before a name that would take it in', () => {
    const turkish = messageTranslator(tr, 'tr');
    expect(turkish('Push failed: The Git server did not answer in time.')).toBe(
      'Push başarısız oldu: Git sunucusu zamanında yanıt vermedi.',
    );
    expect(turkish('Push failed: forge.test:3000 stopped answering.')).toBe(
      'Push başarısız oldu: forge.test:3000 yanıt vermeyi bıraktı.',
    );
    expect(turkish('My: server did not answer in time.')).toBe('My: server zamanında yanıt vermedi.');
  });

  it('translates the words a value brings, each part of a list by itself', () => {
    const turkish = messageTranslator(tr, 'tr');
    expect(
      turkish(
        'compose.yaml fixes names that every worktree\'s preview would share: service "a" sets container_name "x"; service "b" sets container_name "y"; network "n" is external ("n"); and 2 more. Remove them so compose names each stack after its own project (p1).',
      ),
    ).toContain(
      '"a" servisi container_name için "x" belirliyor; "b" servisi container_name için "y" belirliyor; "n" adlı ağ harici ("n"); ve 2 tane daha.',
    );
    expect(turkish('GitHub answered 404 (a private repository needs a GitHub token)')).toBe(
      "GitHub 404 yanıtını verdi (özel depo bir GitHub token'ı ister)",
    );
    expect(turkish('Antigravity API key (all models) quota reached')).toBe(
      'Antigravity API anahtarı (tüm modeller) kotası doldu',
    );
    expect(turkish('Codex 5-hour limit reached')).toBe('Codex 5 saatlik limitine ulaşıldı');
    expect(turkish('Move the ticket to Done as finished. There is nothing to merge.')).toBe(
      "Görevi bitmiş olarak Bitti'ye taşır. Birleştirilecek bir şey yok.",
    );
  });

  it('translates the counted words inside a message of core', () => {
    const turkish = messageTranslator(tr, 'tr');
    expect(
      turkish(
        'main moved on (A-1, A-2 and 1 more) and 5 files now conflict: a.ts, b.ts, c.ts and 2 more; the agent is resolving it now',
      ),
    ).toBe(
      'main ilerledi (A-1, A-2 ve 1 tane daha) ve şimdi 5 dosya çakışıyor: a.ts, b.ts, c.ts ve 2 tane daha; ajan şu anda çözüyor',
    );
    expect(turkish('the merge into main conflicted: a.ts, b.ts')).toBe(
      'main ile birleştirme çakıştı: a.ts, b.ts',
    );
    const rewritten =
      "Nothing was pulled into main: 5 of your 8 commits are already on origin with new hashes, so origin was probably rewritten. Match origin takes origin's history and keeps yours as a backup.";
    expect(
      turkish(`${rewritten} 3 commits are not on origin; Match origin keeps them only in the backup.`),
    ).toMatch(/^main dalına hiçbir şey alınmadı: 8 commit.* 3 commit origin'de yok;/);
  });

  it('takes no longer on a text made up to almost match', () => {
    const made = Object.keys(tr).flatMap((key) => {
      const [head = '', ...parts] = key.split(/\{\w+\}/);
      const between = parts.slice(0, -1).join('');
      return between ? [`${(head + between.repeat(4_000)).slice(0, 3_990)}\u0001`] : [];
    });
    expect(made.length).toBeGreaterThan(50);
    const turkish = messageTranslator(tr, 'tr');
    turkish('one to read the catalog');
    let slowest = 0;
    for (const text of made) {
      const started = performance.now();
      turkish(text);
      slowest = Math.max(slowest, performance.now() - started);
    }
    expect(slowest).toBeLessThan(400);
  });

  it('leaves a very long text as it is, without delay', () => {
    const turkish = messageTranslator(tr, 'tr');
    const long = `main moved on (${'A-1, and '.repeat(5_000)}`;
    const started = performance.now();
    expect(turkish(long)).toBe(long);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
