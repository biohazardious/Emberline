/** Credentials recognisable by their shape: the pre-merge guard finds them, texts shown to a person lose them. */
export const SECRET_PATTERNS: readonly { name: string; regex: RegExp; hint: string }[] = [
  {
    name: 'Anthropic API Key (`sk-ant-...`)',
    regex: /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/,
    hint: 'Remove the hardcoded Anthropic key and read `process.env.ANTHROPIC_API_KEY` at runtime.',
  },
  {
    name: 'OpenAI / Secret API Key (`sk-...`)',
    regex: /\bsk-(?:proj-|live-|test-)?[a-zA-Z0-9]{20,}\b/,
    hint: 'Remove the hardcoded `sk-...` secret key and read it from `process.env.OPENAI_API_KEY` or environment config.',
  },
  {
    name: 'Google / Gemini API Key (`AIza...`)',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
    hint: 'Remove the hardcoded Google/Gemini API key and read `process.env.GEMINI_API_KEY` at runtime.',
  },
  {
    name: 'GitHub Personal Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{24,}\b|\bgithub_pat_[A-Za-z0-9_]{24,}\b/,
    hint: 'Revoke/remove the hardcoded GitHub token and use `process.env.GITHUB_TOKEN`.',
  },
  {
    name: 'GitLab Personal Access Token (`glpat-...`)',
    regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/,
    hint: 'Remove the hardcoded GitLab token and use `process.env.GITLAB_TOKEN`.',
  },
  {
    name: 'AWS Access Key ID (`AKIA...` / `ASIA...`)',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
    hint: 'Remove hardcoded AWS credentials and load via `AWS_ACCESS_KEY_ID` / IAM roles.',
  },
  {
    name: 'Slack Bot/User Token (`xox...`)',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
    hint: 'Remove the hardcoded Slack token and load via `process.env.SLACK_BOT_TOKEN`.',
  },
  {
    name: 'Stripe Live/Test Secret Key',
    regex: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{20,}\b/,
    hint: 'Remove the hardcoded Stripe secret key and load via `process.env.STRIPE_SECRET_KEY`.',
  },
  {
    name: 'Private Cryptographic Key Header (PEM)',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    hint: 'Never commit private keys into the repository. Load private key material from an external secret mount or env variable.',
  },
];

const MASK = '[secret]';

const PRIVATE_KEY_BLOCK =
  /-----BEGIN ([A-Z ]{0,20})PRIVATE KEY-----[\s\S]*?(?:-----END \1PRIVATE KEY-----|$)/g;
/** `scheme://user:password@host`: the password, which may not hold whitespace, a quote or a slash. */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@'"`]{0,200}):[^\s/@'"`]{1,500}@/gi;
/** `API_KEY=…`, `"auth_token": "…"`, `Authorization: Bearer …`. */
const ASSIGNED =
  /\b([a-z0-9_-]{0,60}(?:api[_-]?key|secret[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|private[_-]?key|jwt[_-]?secret|password|passwd))(["']?\s{0,4}[:=]\s{0,4}["']?)([^\s"'`,;]{8,})/gi;
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9+/_.=-]{16,}/gi;

const GLOBAL_PATTERNS = SECRET_PATTERNS.map((p) => new RegExp(p.regex.source, `${p.regex.flags}g`));

/** Code that says where a secret comes from, or its type; an upper-case name is a setting with a value. */
const namesOnly = (name: string, value: string) =>
  /^(?:process\.|import\.|env[.(]|os\.|\$|<|\[|\(|\*{3})/.test(value) ||
  (name !== name.toUpperCase() && /^[A-Za-z_]+(?:[.(]|$)/.test(value));

/**
 * `text` without credentials: the `known` ones wherever they stand, and whatever has the shape of one.
 * Code that only names a secret (`apiKey: process.env.KEY`) stays readable.
 */
export function maskSecrets(text: string, known: readonly string[] = []): string {
  let out = text;
  for (const secret of known) if (secret.length >= 8) out = out.split(secret).join(MASK);
  out = out.replace(PRIVATE_KEY_BLOCK, MASK).replace(URL_PASSWORD, `$1:${MASK}@`);
  for (const pattern of GLOBAL_PATTERNS) out = out.replace(pattern, MASK);
  return out
    .replace(BEARER, `$1 ${MASK}`)
    .replace(ASSIGNED, (all: string, name: string, sep: string, value: string) =>
      namesOnly(name, value) ? all : `${name}${sep}${MASK}`,
    );
}
