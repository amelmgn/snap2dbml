import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const DOUBLE_QUOTE_ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  '"': '"',
  '\\': '\\',
};

/** Index of the closing quote matching `value[0]`, or -1 when unterminated. */
function findClosingQuote(value: string): number {
  const quote = value[0];
  for (let i = 1; i < value.length; i++) {
    if (quote === '"' && value[i] === '\\') {
      i++;
      continue;
    }
    if (value[i] === quote) return i;
  }
  return -1;
}

function parseValue(raw: string, lineNumber: number): string {
  const value = raw.trim();
  const quote = value[0];

  if (quote === '"' || quote === "'") {
    const end = findClosingQuote(value);
    if (end === -1) {
      throw new Error(`Unterminated quoted value on line ${lineNumber}`);
    }
    const rest = value.slice(end + 1).trim();
    if (rest.length > 0 && !rest.startsWith('#')) {
      throw new Error(`Unexpected characters after quoted value on line ${lineNumber}`);
    }
    const inner = value.slice(1, end);
    return quote === '"'
      ? inner.replace(/\\(.)/g, (match, ch: string) => DOUBLE_QUOTE_ESCAPES[ch] ?? match)
      : inner;
  }

  // Unquoted: an inline comment starts at whitespace followed by "#"
  const commentIndex = value.search(/\s#/);
  return (commentIndex === -1 ? value : value.slice(0, commentIndex)).trim();
}

/**
 * Parse dotenv-style content: `KEY=value` lines, optional `export ` prefix,
 * `#` comments, and single- or double-quoted values. Double-quoted values
 * support `\n`, `\r`, `\t`, `\"`, and `\\` escapes.
 */
export function parseEnvFile(content: string): Map<string, string> {
  const result = new Map<string, string>();
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const line = lines[i].trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    const statement = line.startsWith('export ') ? line.slice('export '.length).trimStart() : line;
    const separator = statement.indexOf('=');
    if (separator === -1) {
      throw new Error(`Expected KEY=value on line ${lineNumber}`);
    }

    const key = statement.slice(0, separator).trim();
    if (!KEY_PATTERN.test(key)) {
      throw new Error(`Invalid variable name on line ${lineNumber}`);
    }

    result.set(key, parseValue(statement.slice(separator + 1), lineNumber));
  }

  return result;
}

/**
 * Load variables from a dotenv-style file into `env` (default `process.env`).
 * Variables already present in `env` take precedence and are left unchanged,
 * matching Node's own env-file precedence. Returns the names that were set.
 * Error messages never include variable values.
 */
export function loadEnvFile(filePath: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    throw new Error(`Env file not found: ${filePath}`);
  }

  let parsed: Map<string, string>;
  try {
    parsed = parseEnvFile(readFileSync(resolved, 'utf-8'));
  } catch (err) {
    throw new Error(
      `Failed to parse env file ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const loaded: string[] = [];
  for (const [key, value] of parsed) {
    if (env[key] !== undefined) continue;
    env[key] = value;
    loaded.push(key);
  }
  return loaded;
}
