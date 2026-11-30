import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
  return { available: samlBinary() !== null, accounts: listSamlAccounts() };
}

export function isKnownSamlAccount(name: string): boolean {
  return listSamlAccounts().includes(name);
}
