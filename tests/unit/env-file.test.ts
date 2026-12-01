import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadEnvFile, parseEnvFile } from '../../src/env-file.js';

describe('parseEnvFile', () => {
  it('parses plain assignments, comments, blank lines, and export prefixes', () => {
    const parsed = parseEnvFile([
      '# Secrets for sync',
      '',
      'DIRECTUS_TOKEN=abc123',
      'export GITHUB_TOKEN=ghp_xyz',
      '  SPACED = value with spaces  ',
      'EMPTY=',
    ].join('\n'));

    expect(Object.fromEntries(parsed)).toEqual({
      DIRECTUS_TOKEN: 'abc123',
      GITHUB_TOKEN: 'ghp_xyz',
      SPACED: 'value with spaces',
      EMPTY: '',
    });
  });

  it('strips inline comments from unquoted values but keeps # inside values', () => {
    const parsed = parseEnvFile('A=value # comment\nB=pass#word\n');
    expect(parsed.get('A')).toBe('value');
    expect(parsed.get('B')).toBe('pass#word');
  });

  it('keeps quoted values verbatim and expands escapes only in double quotes', () => {
    const parsed = parseEnvFile([
      'SINGLE=\'a # b \\n\'',
      'DOUBLE="line1\\nline2 \\"quoted\\" \\\\"',
      'TRAILING="value" # comment',
    ].join('\n'));

    expect(parsed.get('SINGLE')).toBe('a # b \\n');
    expect(parsed.get('DOUBLE')).toBe('line1\nline2 "quoted" \\');
    expect(parsed.get('TRAILING')).toBe('value');
  });

  it('handles CRLF line endings and a UTF-8 BOM', () => {
    const parsed = parseEnvFile('\uFEFFA=1\r\nB=2\r\n');
    expect(Object.fromEntries(parsed)).toEqual({ A: '1', B: '2' });
  });

  it('lets a later assignment override an earlier one', () => {
    expect(parseEnvFile('A=1\nA=2').get('A')).toBe('2');
  });

  it.each([
    ['NO_EQUALS_SIGN', /Expected KEY=value on line 1/],
    ['1BAD=value', /Invalid variable name on line 1/],
    ['A=1\nB="unterminated', /Unterminated quoted value on line 2/],
    ['A="value" trailing', /Unexpected characters after quoted value on line 1/],
  ])('rejects malformed input %j', (content, message) => {
    expect(() => parseEnvFile(content)).toThrow(message);
  });
});

describe('loadEnvFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'snap2dbml-env-file-'));

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function writeEnv(content: string): string {
    const path = join(dir, `env-${Math.random().toString(36).slice(2)}`);
    writeFileSync(path, content);
    return path;
  }

  it('sets missing variables and keeps existing ones', () => {
    const env: NodeJS.ProcessEnv = { GITHUB_TOKEN: 'from-shell' };
    const loaded = loadEnvFile(writeEnv('DIRECTUS_TOKEN=from-file\nGITHUB_TOKEN=from-file\n'), env);

    expect(loaded).toEqual(['DIRECTUS_TOKEN']);
    expect(env).toEqual({ DIRECTUS_TOKEN: 'from-file', GITHUB_TOKEN: 'from-shell' });
  });

  it('treats an existing empty variable as set', () => {
    const env: NodeJS.ProcessEnv = { TOKEN: '' };
    loadEnvFile(writeEnv('TOKEN=from-file'), env);
    expect(env.TOKEN).toBe('');
  });

  it('reports a missing file', () => {
    expect(() => loadEnvFile(join(dir, 'missing.env'), {})).toThrow(/Env file not found/);
  });

  it('reports parse errors with the file and line but without values', () => {
    const path = writeEnv('SECRET=s3cr3t-value\nSECRET2="s3cr3t-unterminated\n');
    let message = '';
    try {
      loadEnvFile(path, {});
    } catch (err) {
      message = (err as Error).message;
    }

    expect(message).toContain(`Failed to parse env file ${path}`);
    expect(message).toContain('line 2');
    expect(message).not.toContain('s3cr3t');
  });
});
