import { describe, expect, it } from 'vitest';
import { inAnotherLanguage, tooShortForALanguage } from './language.js';

const GERMAN =
  'Meinen Sie eine Pipeline, die bei jeder Änderung Tests ausführt, oder die Anbindung an einen Server? Das kann ich nicht wissen.';
const TURKISH =
  'Hangisini istiyorsunuz: Gitea sunucusunu bağlamak mı, yoksa her değişiklikte testleri çalıştıran bir akış mı?';
const ENGLISH =
  'I can write the pipeline for you. It runs the tests with every push, and the result is on this page.';

describe('the language of an answer', () => {
  it('is another one than the person chose', () => {
    expect(inAnotherLanguage(GERMAN, 'tr', 'gitea pipeline')).toBe(true);
    expect(inAnotherLanguage(GERMAN, 'en', 'gitea pipeline')).toBe(true);
    expect(inAnotherLanguage(ENGLISH, 'tr', 'gitea pipeline')).toBe(true);
    expect(inAnotherLanguage(TURKISH, 'en', 'gitea pipeline')).toBe(true);
    const mixed = `${TURKISH} 1. Eine Datei schreiben, die bei jedem Push die Tests ausführt und das Ergebnis zeigt. 2. Den Server verbinden, damit der Code dort liegt.`;
    expect(inAnotherLanguage(mixed, 'tr', 'gitea pipeline')).toBe(true);
  });

  it('is the chosen one, also with names, code and quotations of another', () => {
    expect(inAnotherLanguage(TURKISH, 'tr', 'gitea pipeline')).toBe(false);
    expect(inAnotherLanguage(ENGLISH, 'en', 'gitea pipeline')).toBe(false);
    expect(inAnotherLanguage(`${TURKISH} \`der und die das ist nicht\``, 'tr', 'x')).toBe(false);
    expect(
      inAnotherLanguage(`The task "Das ist nicht der Ort für die Liste" is ready to start.`, 'en', 'x'),
    ).toBe(false);
    expect(inAnotherLanguage('Docker Compose', 'tr', 'x')).toBe(false);
  });

  it('may be the one the person wrote whole sentences in', () => {
    const message =
      'Bitte lege eine Aufgabe an, damit der Bestand für jeden Artikel eingestellt werden kann.';
    expect(inAnotherLanguage(GERMAN, 'tr', message)).toBe(false);
    expect(inAnotherLanguage(ENGLISH, 'tr', message)).toBe(true);
    expect(tooShortForALanguage('gitea pipeline')).toBe(true);
    expect(tooShortForALanguage(message)).toBe(false);
  });
});
