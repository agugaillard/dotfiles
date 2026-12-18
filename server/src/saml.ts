import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filterAwsProfileNames } from './awsProfileFilters.js';

const SAML_CONFIG = path.join(os.homedir(), '.saml2aws');
const BINARY_CANDIDATES = ['/opt/homebrew/bin/saml2aws', '/usr/local/bin/saml2aws', '/usr/bin/saml2aws'];

export type SamlStatus = {
  available: boolean;
  accounts: string[];
};

let binaryCache: { at: number; value: string | null } | null = null;

export function samlBinary(): string | null {
  if (binaryCache && Date.now() - binaryCache.at < 60_000) return binaryCache.value;

  const found = (() => {
    for (const candidate of BINARY_CANDIDATES) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // keep looking
      }
    }
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (!dir) continue;
      const candidate = path.join(dir, 'saml2aws');
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // keep looking
      }
    }
    return null;
  })();

  binaryCache = { at: Date.now(), value: found };
  return found;
}

export function listSamlAccounts(): string[] {
  let text: string;
  try {
    text = fs.readFileSync(SAML_CONFIG, 'utf8');
  } catch {
    return [];
  }

  const names = [...text.matchAll(/^\s*\[([^\]]+)\]\s*$/gm)]
    .map((match) => (match[1] ?? '').trim())
    .filter(Boolean);

  return [...new Set(names)];
}

export function samlStatus(): SamlStatus {
  return {
    available: samlBinary() !== null,
    accounts: filterAwsProfileNames(listSamlAccounts()),
  };
}

export function isKnownSamlAccount(name: string): boolean {
  return listSamlAccounts().includes(name);
}

export class SamlError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'SamlError';
    this.status = status;
  }
}

export type SamlLoginResult = {
  ok: boolean;
  mfaRequired: boolean;
  output: string;
};

/** Strip the terminal control sequences saml2aws emits when it is not attached to a TTY. */
function cleanOutput(raw: string): string {
  return raw
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\u001b[()][A-Za-z0-9]/g, '')
    .replace(/\u001b[78]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim();
}

/**
 * Runs a non-interactive login. saml2aws already stores the username and
 * password, so `--skip-prompt` avoids both prompts; the MFA token is passed
 * explicitly when the IdP asks for it.
 */
export async function runSamlLogin(account: string, mfaToken?: string): Promise<SamlLoginResult> {
  const binary = samlBinary();
  if (!binary) throw new SamlError('saml2aws is not installed on this machine', 503);
  if (!isKnownSamlAccount(account)) throw new SamlError(`Unknown SAML account "${account}"`, 400);

  const token = mfaToken?.trim() ?? '';
  if (token && !/^\d{6,8}$/.test(token)) {
    throw new SamlError('The MFA token must be 6 to 8 digits.', 400);
  }

  const args = ['login', '-a', account, '--skip-prompt'];
  if (token) args.push(`--mfa-token=${token}`);

  return new Promise<SamlLoginResult>((resolve) => {
    const child = spawn(binary, args, {
      env: { ...process.env, TERM: process.env.TERM || 'dumb' },
      // No TTY: saml2aws must fail fast instead of blocking on a prompt.
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 20_000) output = output.slice(-20_000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2_000);
    }, 45_000);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, mfaRequired: false, output: `${output}\n${err.message}` });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const askedMfa = /Security Token/i.test(output);
      resolve({
        ok: code === 0,
        mfaRequired: !token && askedMfa,
        output: timedOut
          ? `${cleanOutput(output)}\n[saml2aws no respondió en 45s]`.trim()
          : cleanOutput(output),
      });
    });
  });
}
