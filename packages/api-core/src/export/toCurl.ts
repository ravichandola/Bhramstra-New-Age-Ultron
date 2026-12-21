import type { CompiledRequest } from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';

export type CurlShell = 'posix' | 'powershell' | 'cmd';

export interface ToCurlOptions {
  shell?: CurlShell;
}

/** Converts a secret or credential header name into a safe uppercase shell env var name. */
export function secretEnvName(name: string): string {
  const cleaned = name.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!cleaned) return 'SECRET';
  return /^[A-Z_]/.test(cleaned) ? cleaned : `SECRET_${cleaned}`;
}

/** Strips CR/LF/NUL so exported header names, values, and file refs never split a shell command. */
const singleLine = (value: string): string => value.replace(/[\r\n\0]+/g, ' ');
const cmdLineText = (value: string): string => value.replace(/[\r\n\0]+/g, ' ');

/** Quotes a literal string safely for the chosen shell with no variable or command expansion. */
export function shellQuoteFor(value: string, shell: CurlShell = 'posix'): string {
  if (shell === 'posix') {
    return `'${value.replace(/'/g, "'\\''")}'`;
  }
  if (shell === 'powershell') {
    // PowerShell treats curly single quotes as string delimiters as well as ASCII `'`.
    return `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, (ch) => ch + ch)}'`;
  }
  // cmd.exe: escape `%` as `%%` so `%VAR%` never expands, and escape backslashes/quotes for C runtime argv parsing.
  const sanitized = cmdLineText(value)
    .replace(/%/g, '%%')
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1');
  return `"${sanitized}"`;
}

/** Convenience POSIX single-quoter (reused by existing Workbench formatters). */
export const shellQuote = (value: string): string => shellQuoteFor(value, 'posix');

type Segment = { kind: 'literal'; text: string } | { kind: 'env'; name: string };

function formatEnvPlaceholder(envName: string, shell: CurlShell): string {
  if (shell === 'powershell') return `$env:${envName}`;
  if (shell === 'cmd') return `%${envName}%`;
  return `$${envName}`;
}

function escapeDoubleSegment(text: string, shell: CurlShell): string {
  if (shell === 'posix') {
    return text.replace(/[\\"$`]/g, (ch) => `\\${ch}`);
  }
  if (shell === 'powershell') {
    return text.replace(/[`"$]/g, (ch) => `\`${ch}`);
  }
  return cmdLineText(text)
    .replace(/%/g, '%%')
    .replace(/(\\*)"/g, '$1$1\\"')
    .replace(/(\\+)$/, '$1$1');
}

function quoteSegments(segments: readonly Segment[], shell: CurlShell): string {
  const hasEnv = segments.some((s) => s.kind === 'env');
  if (!hasEnv) {
    return shellQuoteFor(segments.map((s) => (s.kind === 'literal' ? s.text : '')).join(''), shell);
  }
  const inner = segments.map((s, idx) => {
    if (s.kind === 'literal') return escapeDoubleSegment(s.text, shell);
    if (shell !== 'posix') return formatEnvPlaceholder(s.name, shell);
    const next = segments[idx + 1];
    const needsBraces = next?.kind === 'literal' && /^[A-Za-z0-9_]/.test(next.text);
    return needsBraces ? `\${${s.name}}` : `$${s.name}`;
  }).join('');
  return `"${inner}"`;
}

function envComment(vars: readonly string[], shell: CurlShell): string {
  const list = vars.map((name) => formatEnvPlaceholder(name, shell)).join(', ');
  return shell === 'cmd'
    ? `REM Set environment variables before running: ${list}`
    : `# Set environment variables before running: ${list}`;
}

function continuation(shell: CurlShell): string {
  if (shell === 'powershell') return ' `\n  ';
  if (shell === 'cmd') return ' ^\n  ';
  return ' \\\n  ';
}

function cleanFileRef(fileRef: string): string {
  return singleLine(fileRef).replace(/;/g, '');
}

/**
 * Generates a shell-safe cURL command from a compiled request.
 * Secret references are emitted as environment variable placeholders (`$TOKEN`, `$env:TOKEN`, `%TOKEN%`)
 * and credential-named literal headers or multipart text fields are redacted so values never leak.
 */
export function toCurl(compiled: CompiledRequest, options: ToCurlOptions = {}): string {
  const shell: CurlShell = options.shell ?? 'posix';
  const envVars: string[] = [];
  const trackEnv = (rawName: string): string => {
    const env = secretEnvName(rawName);
    if (!envVars.includes(env)) envVars.push(env);
    return env;
  };

  const method = compiled.method.toUpperCase();
  const { headers, body, auth } = compiled;
  const urlSegments: Segment[] = [{ kind: 'literal', text: singleLine(compiled.url) }];
  if (auth.type === 'api_key' && auth.values.location === 'query') {
    const env = trackEnv(auth.values.value.secret);
    const sep = compiled.url.includes('?') ? '&' : '?';
    urlSegments.push(
      { kind: 'literal', text: `${sep}${encodeURIComponent(singleLine(auth.values.name.trim()))}=` },
      { kind: 'env', name: env },
    );
  }

  // HEAD needs -I: `-X HEAD` makes curl wait for a body that never arrives.
  const parts: string[] = [
    method === 'HEAD'
      ? `curl -I ${quoteSegments(urlSegments, shell)}`
      : `curl -X ${method} ${quoteSegments(urlSegments, shell)}`,
  ];

  let hasContentType = false;
  for (const [rawName, rawValue] of headers) {
    const name = singleLine(rawName);
    const lower = name.toLowerCase();
    if (body?.kind === 'multipart' && lower === 'content-type') continue;
    if (lower === 'content-type') hasContentType = true;

    if (isCredentialName(name.trim())) {
      const env = trackEnv(name);
      const scheme = /^(Bearer|Basic)\s+/i.exec(rawValue.trim())?.[0] ?? '';
      parts.push(`-H ${quoteSegments([{ kind: 'literal', text: `${name}: ${scheme}` }, { kind: 'env', name: env }], shell)}`);
      continue;
    }
    parts.push(`-H ${shellQuoteFor(`${name}: ${singleLine(rawValue)}`, shell)}`);
  }

  if (auth.type === 'bearer') {
    const env = trackEnv(auth.values.token.secret);
    parts.push(`-H ${quoteSegments([{ kind: 'literal', text: 'Authorization: Bearer ' }, { kind: 'env', name: env }], shell)}`);
  } else if (auth.type === 'basic') {
    const env = trackEnv(auth.values.password.secret);
    parts.push(`-u ${quoteSegments([{ kind: 'literal', text: `${singleLine(auth.values.username)}:` }, { kind: 'env', name: env }], shell)}`);
  } else if (auth.type === 'api_key' && auth.values.location === 'header') {
    const env = trackEnv(auth.values.value.secret);
    const keyName = singleLine(auth.values.name.trim());
    parts.push(`-H ${quoteSegments([{ kind: 'literal', text: `${keyName}: ` }, { kind: 'env', name: env }], shell)}`);
  } else if (auth.type === 'oauth2') {
    const env = trackEnv('ACCESS_TOKEN');
    parts.push(`-H ${quoteSegments([{ kind: 'literal', text: 'Authorization: Bearer ' }, { kind: 'env', name: env }], shell)}`);
  }

  if (method !== 'GET' && method !== 'HEAD') {
    if (body?.kind === 'raw') {
      if (body.mime.trim() && !hasContentType) {
        parts.push(`-H ${shellQuoteFor(`Content-Type: ${singleLine(body.mime.trim())}`, shell)}`);
      }
      parts.push(`-d ${shellQuoteFor(body.text, shell)}`);
    } else if (body?.kind === 'urlencoded') {
      if (!hasContentType) {
        parts.push(`-H ${shellQuoteFor('Content-Type: application/x-www-form-urlencoded', shell)}`);
      }
      parts.push(`--data-raw ${shellQuoteFor(body.text, shell)}`);
    } else if (body?.kind === 'multipart') {
      for (const part of body.parts) {
        const key = singleLine(part.key);
        if (part.kind === 'file') {
          const typeSuffix = part.contentType ? `;type=${singleLine(part.contentType)}` : '';
          parts.push(`-F ${shellQuoteFor(`${key}=@${cleanFileRef(part.fileRef)}${typeSuffix}`, shell)}`);
        } else if (isCredentialName(key.trim())) {
          const env = trackEnv(key);
          // Use --form-string so values starting with @ or < never read local files when pasted.
          parts.push(`--form-string ${quoteSegments([{ kind: 'literal', text: `${key}=` }, { kind: 'env', name: env }], shell)}`);
        } else {
          parts.push(`--form-string ${shellQuoteFor(`${key}=${part.value}`, shell)}`);
        }
      }
    } else if (body?.kind === 'binary') {
      const mime = body.contentType?.trim() || 'application/octet-stream';
      if (!hasContentType) {
        parts.push(`-H ${shellQuoteFor(`Content-Type: ${singleLine(mime)}`, shell)}`);
      }
      parts.push(`--data-binary ${shellQuoteFor(`@${cleanFileRef(body.fileRef)}`, shell)}`);
    }
  }

  const command = parts.join(continuation(shell));
  const comments: string[] = [];
  if (auth.type === 'profile') {
    const prefix = shell === 'cmd' ? 'REM' : '#';
    comments.push(`${prefix} Auth profile "${singleLine(auth.values.name)}" — resolve before running.`);
  }
  if (envVars.length > 0) comments.push(envComment(envVars, shell));
  return comments.length > 0 ? `${comments.join('\n')}\n${command}` : command;
}
