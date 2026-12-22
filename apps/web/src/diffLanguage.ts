const LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  md: 'markdown',
  mdx: 'markdown',
  css: 'css',
  html: 'html',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'shell',
  bash: 'shell',
  py: 'python',
  go: 'go',
  rs: 'rust',
  sql: 'sql',
};

/** Monaco's language for a file, from its extension. */
export function detectLanguage(filePath: string): string {
  return LANGUAGES[filePath.split('.').pop()?.toLowerCase() ?? ''] ?? 'plaintext';
}
