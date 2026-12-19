import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

type OrcaRuntimeTransport = {
  kind?: string;
  endpoint?: string;
};

type OrcaRuntimeMetadata = {
  runtimeId?: string;
  authToken?: string;
  transports?: OrcaRuntimeTransport[];
};

export type OrcaQueuedMessage = {
  messageId: string;
  text: string;
  kind: string;
  state: string | null;
};

export type OrcaAgentRuntimeStatus = {
  working: boolean;
  fence: number | null;
  queuedMessages: OrcaQueuedMessage[];
  queuePaused: boolean;
};

type RuntimeRecord = Record<string, unknown>;

function asRecord(value: unknown): RuntimeRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RuntimeRecord)
    : {};
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function runtimeMetadataPaths(): string[] {
  const paths: string[] = [];
  const explicit = process.env.ORCA_RUNTIME_METADATA?.trim();
  if (explicit) paths.push(explicit);
  const userData = process.env.ORCA_USER_DATA_PATH?.trim();
  if (userData) paths.push(join(userData, 'orca-runtime.json'));
  if (process.platform === 'darwin') {
    paths.push(
      join(homedir(), 'Library', 'Application Support', 'orca', 'orca-runtime.json'),
    );
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim();
    if (appData) paths.push(join(appData, 'orca', 'orca-runtime.json'));
  } else {
    paths.push(join(homedir(), '.config', 'orca', 'orca-runtime.json'));
  }
  return [...new Set(paths)];
}

async function readRuntimeMetadata(): Promise<OrcaRuntimeMetadata> {
  let lastError: unknown = null;
  for (const metadataPath of runtimeMetadataPaths()) {
    try {
      const raw = await readFile(metadataPath, 'utf8');
      const parsed = JSON.parse(raw) as OrcaRuntimeMetadata;
      if (!parsed.authToken || !Array.isArray(parsed.transports)) {
        throw new Error(`Orca runtime metadata is incomplete at ${metadataPath}.`);
      }
      return parsed;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    lastError instanceof Error
      ? lastError.message
      : 'Orca runtime metadata is unavailable.',
  );
}

async function sendLocalRuntimeRequest(
  method: string,
  params: unknown,
  timeoutMs = 10_000,
): Promise<unknown> {
  const metadata = await readRuntimeMetadata();
  const transport = metadata.transports?.find(
    (item) =>
      (item.kind === 'unix' || item.kind === 'named-pipe') &&
      typeof item.endpoint === 'string',
  );
  if (!transport?.endpoint) {
    throw new Error('Orca runtime has no local transport.');
  }
  const endpoint = transport.endpoint;
  const authToken = metadata.authToken ?? '';
  const requestId = randomBytes(16).toString('hex');

  return await new Promise((resolve, reject) => {
    const socket = connect(endpoint);
    let buffer = '';
    let settled = false;
    const finish = (error: Error | null, result?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(
      () => finish(new Error('Orca runtime did not respond in time.')),
      timeoutMs,
    );
    socket.setEncoding('utf8');
    socket.once('error', (error) =>
      finish(
        error instanceof Error
          ? error
          : new Error('Could not reach the Orca runtime.'),
      ),
    );
    socket.once('close', () => {
      if (!settled) finish(new Error('Orca runtime closed the connection.'));
    });
    socket.on('connect', () => {
      socket.write(
        `${JSON.stringify({
          id: requestId,
          authToken,
          method,
          params,
        })}\n`,
      );
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline === -1) return;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let frame: RuntimeRecord;
        try {
          frame = JSON.parse(line) as RuntimeRecord;
        } catch {
          finish(new Error('Orca runtime returned an invalid response.'));
          return;
        }
        if (frame._keepalive === true) continue;
        if (frame.id !== requestId) continue;
        if (frame.ok === false) {
          const error = asRecord(frame.error);
          finish(
            new Error(
              asText(error.message) || 'The Orca runtime rejected the request.',
            ),
          );
          return;
        }
        finish(null, frame.result);
        return;
      }
    });
  });
}

function runtimeHistoryPage(value: unknown): RuntimeRecord {
  const result = asRecord(value);
  if (result.ok === false) {
    const refusal = asRecord(result.refusal);
    throw new Error(
      asText(refusal.message) || 'Orca could not read this chat session.',
    );
  }
  return asRecord(result.page);
}

async function readHistoryPage(sessionId: string): Promise<RuntimeRecord> {
  const result = await sendLocalRuntimeRequest('agentSession.history', {
    sessionId,
    direction: 'tail',
    limit: 1,
  });
  return runtimeHistoryPage(result);
}

const HISTORY_PAGE_LIMIT = 200;
const MAX_HISTORY_PAGES = 250;

/**
 * Reads the complete local chat history, paging backwards from the newest
 * entries. Returns null when the Orca runtime is unavailable or refuses.
 */
export async function readOrcaAgentHistory(
  sessionId: string,
  environment?: string | null,
): Promise<{ items: unknown[]; complete: boolean } | null> {
  if (!isLocalOrcaEnvironment(environment)) return null;
  try {
    let page = runtimeHistoryPage(
      await sendLocalRuntimeRequest('agentSession.history', {
        sessionId,
        direction: 'tail',
        limit: HISTORY_PAGE_LIMIT,
      }),
    );
    const pages: unknown[][] = [];
    let complete = false;
    for (let count = 0; count < MAX_HISTORY_PAGES; count += 1) {
      pages.push(Array.isArray(page.items) ? page.items : []);
      if (page.hasOlder !== true) {
        complete = true;
        break;
      }
      const window = asRecord(page.window);
      const cursor = asRecord(window.nextCursor);
      const epoch = asText(cursor.epoch);
      const sequence = Number(cursor.sequence);
      if (!epoch || !Number.isFinite(sequence)) break;
      page = runtimeHistoryPage(
        await sendLocalRuntimeRequest('agentSession.history', {
          sessionId,
          direction: 'before',
          cursor: { epoch, sequence },
          limit: HISTORY_PAGE_LIMIT,
        }),
      );
    }
    return { items: pages.reverse().flat(), complete };
  } catch {
    return null;
  }
}

function queuedMessageText(body: RuntimeRecord): string {
  const blocks = body.blocks;
  if (Array.isArray(blocks)) {
    const text = blocks
      .map((block) => {
        const item = asRecord(block);
        return item.type === 'text' && typeof item.text === 'string'
          ? item.text
          : '';
      })
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  const command = asRecord(body.command);
  return asText(command.name) || asText(body.text);
}

function mapQueuedMessages(value: unknown): OrcaQueuedMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    const item = asRecord(raw);
    const messageId = asText(item.messageId);
    if (!messageId) return [];
    const body = asRecord(item.body);
    return [
      {
        messageId,
        text: queuedMessageText(body),
        kind: asText(body.kind) || 'message',
        state: asText(item.state) || null,
      },
    ];
  });
}

export function isLocalOrcaEnvironment(
  environment?: string | null,
): boolean {
  const id = environment?.trim();
  return !id || id === 'local';
}

export async function renameOrcaAgent(
  sessionId: string,
  name: string,
  environment?: string | null,
): Promise<{ renamed: boolean; name: string | null; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      renamed: false,
      name: null,
      error: 'Renaming is only available for local Orca agents.',
    };
  }
  const title = name.trim();
  if (!title) {
    return { renamed: false, name: null, error: 'Title is required.' };
  }
  try {
    const result = asRecord(
      await sendLocalRuntimeRequest('agentSession.rename', {
        sessionId,
        name: title,
      }),
    );
    return {
      renamed: result.applied !== false,
      name: asText(result.name) || title,
    };
  } catch (error) {
    return {
      renamed: false,
      name: null,
      error:
        error instanceof Error
          ? error.message
          : 'Could not rename the Orca session.',
    };
  }
}

export async function readOrcaAgentModel(
  sessionId: string,
  environment?: string | null,
): Promise<string | null> {
  if (!isLocalOrcaEnvironment(environment)) return null;
  try {
    const result = asRecord(
      await sendLocalRuntimeRequest('agentSession.options', { sessionId }),
    );
    const current = asRecord(result.current);
    return asText(current.model) || null;
  } catch {
    return null;
  }
}

export async function readOrcaRuntimeStatus(
  sessionId: string,
  environment?: string | null,
): Promise<OrcaAgentRuntimeStatus | null> {
  if (!isLocalOrcaEnvironment(environment)) return null;
  try {
    const page = await readHistoryPage(sessionId);
    const fence = Number(page.fence);
    return {
      working: page.working === true,
      fence: Number.isFinite(fence) && fence > 0 ? fence : null,
      queuedMessages: mapQueuedMessages(page.queuedMessages),
      queuePaused: page.queuePause != null,
    };
  } catch {
    return null;
  }
}

function stableJson(value: unknown): string {
  if (typeof value !== 'object' || value === null) {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  const record = value as RuntimeRecord;
  return `{${Object.entries(record)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
    .join(',')}}`;
}

const QUEUED_MESSAGE_STRIPPED_BODY_KEYS = [
  'from',
  'typedBy',
  'quoted',
  'origin',
  'asker',
  'connectorConversation',
  'leaveEligible',
  'connectorDelivery',
  'connectorClaim',
  'carriedCards',
  'carriedAskers',
  'memorySource',
  'triggeredBy',
  'automationRun',
  'itemOwner',
] as const;

function queuedMessageFingerprint(
  sessionId: string,
  body: RuntimeRecord,
): string {
  const normalized: RuntimeRecord = { ...body };
  if (asText(body.kind) === 'message') {
    for (const key of QUEUED_MESSAGE_STRIPPED_BODY_KEYS) {
      delete normalized[key];
    }
  }
  return createHash('sha256')
    .update(
      stableJson({
        method: 'agentSession.send',
        sessionId,
        fields: { body: normalized },
      }),
    )
    .digest('hex');
}

function isEditableQueuedMessage(body: RuntimeRecord): boolean {
  if (asText(body.kind) !== 'message') return false;
  if (body.command !== undefined) return false;
  if (asText(body.origin) === 'automation-run') return false;
  const blocks = Array.isArray(body.blocks) ? body.blocks : [];
  if (blocks.length === 0) return false;
  return blocks.every((raw) => asText(asRecord(raw).type) === 'text');
}

function operationId(): string {
  return `${Date.now()}-${randomBytes(16).toString('hex')}`;
}

function envelope(
  method: string,
  sessionId: string,
  fence: number,
  fields: RuntimeRecord,
): RuntimeRecord {
  const fingerprint = createHash('sha256')
    .update(stableJson({ method, sessionId, fields }))
    .digest('hex');
  return {
    sessionId,
    clientOperationId: operationId(),
    expectedRuntimeFence: fence,
    payloadFingerprint: fingerprint,
  };
}

async function runtimeMutation(
  sessionId: string,
  method: string,
  fields: RuntimeRecord,
  knownFence?: number,
  fingerprintMethod = method,
): Promise<RuntimeRecord> {
  const fence = knownFence ?? Number((await readHistoryPage(sessionId)).fence);
  if (!Number.isFinite(fence) || fence <= 0) {
    throw new Error('Orca has no writable runtime fence for this chat.');
  }
  const result = asRecord(
    await sendLocalRuntimeRequest(method, {
      envelope: envelope(fingerprintMethod, sessionId, fence, fields),
      ...fields,
    }),
  );
  if (result.ok === false) {
    const refusal = asRecord(result.refusal);
    throw new Error(
      asText(refusal.message) || 'Orca refused the chat operation.',
    );
  }
  return asRecord(result.value);
}

export async function closeOrcaAgent(
  sessionId: string,
  environment?: string | null,
): Promise<{ closed: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      closed: false,
      error: 'Closing a session is only available for local Orca agents.',
    };
  }
  try {
    const result = asRecord(
      await sendLocalRuntimeRequest('agentSession.close', { sessionId }),
    );
    if (result.ok === false) {
      const refusal = asRecord(result.refusal);
      return {
        closed: false,
        error:
          asText(refusal.message) || 'Orca refused to close the session.',
      };
    }
    return { closed: true };
  } catch (error) {
    return {
      closed: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not close the Orca session.',
    };
  }
}

export async function stopOrcaAgent(
  sessionId: string,
  environment?: string | null,
): Promise<{ stopped: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      stopped: false,
      error: 'Stopping a chat is only available for local Orca agents.',
    };
  }
  try {
    const page = await readHistoryPage(sessionId);
    if (page.working !== true) return { stopped: false };
    const fence = Number(page.fence);
    const latestTurn = asRecord(page.latestTurn);
    const turn = asRecord(latestTurn.turn);
    const turnId = asText(turn.turnId);
    const fields: RuntimeRecord = turnId ? { turnId } : {};
    const value = await runtimeMutation(
      sessionId,
      'agentSession.cancel',
      fields,
      fence,
    );
    return { stopped: value.cancelled !== false };
  } catch (error) {
    return {
      stopped: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not stop the Orca chat.',
    };
  }
}

export async function deleteOrcaQueuedMessage(
  sessionId: string,
  messageId: string,
  environment?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      ok: false,
      error: 'Queue changes are only available for local Orca agents.',
    };
  }
  try {
    const value = await runtimeMutation(
      sessionId,
      'agentSession.queuedMessageDelete',
      { messageId },
    );
    return { ok: value.deleted !== false };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not remove the queued message.',
    };
  }
}

export type OrcaSkillReference = {
  name: string;
  path: string;
};

export async function sendOrcaAgentWithSkills(
  sessionId: string,
  text: string,
  skills: OrcaSkillReference[],
  environment?: string | null,
): Promise<{
  sent: boolean;
  requestId: string | null;
  delivery: string | null;
  error?: string;
}> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      sent: false,
      requestId: null,
      delivery: null,
      error: 'Skill references are only available for local Orca agents.',
    };
  }
  if (skills.length === 0) {
    return {
      sent: false,
      requestId: null,
      delivery: null,
      error: 'No skill references were provided.',
    };
  }
  try {
    const page = await readHistoryPage(sessionId);
    const fence = Number(page.fence);
    if (!Number.isFinite(fence) || fence <= 0) {
      throw new Error('Orca has no writable runtime fence for this chat.');
    }
    const body: RuntimeRecord = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }],
      skills: skills.map((skill) => ({ name: skill.name, path: skill.path })),
    };
    const value = await runtimeMutation(
      sessionId,
      'agentSession.send',
      { body },
      fence,
    );
    return {
      sent: true,
      requestId: asText(value.clientMessageId) || null,
      delivery: asText(value.delivery) || null,
    };
  } catch (error) {
    return {
      sent: false,
      requestId: null,
      delivery: null,
      error:
        error instanceof Error ? error.message : 'Could not send the message.',
    };
  }
}

export async function sendOrcaQueuedMessage(
  sessionId: string,
  messageId: string,
  environment?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      ok: false,
      error: 'Queue changes are only available for local Orca agents.',
    };
  }
  try {
    await runtimeMutation(sessionId, 'agentSession.queuedMessageSend', {
      messageId,
    });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not send the queued message.',
    };
  }
}

export async function updateOrcaQueuedMessage(
  sessionId: string,
  messageId: string,
  text: string,
  environment?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      ok: false,
      error: 'Queue changes are only available for local Orca agents.',
    };
  }
  const nextText = text.trim();
  if (!nextText) {
    return { ok: false, error: 'Message text is required.' };
  }
  try {
    const page = await readHistoryPage(sessionId);
    const queue = Array.isArray(page.queuedMessages) ? page.queuedMessages : [];
    const record = queue
      .map(asRecord)
      .find((item) => asText(item.messageId) === messageId);
    if (!record) {
      return { ok: false, error: 'No queued message by that id.' };
    }
    const body = asRecord(record.body);
    if (!isEditableQueuedMessage(body)) {
      return { ok: false, error: 'This queued message cannot be edited.' };
    }
    const fence = Number(page.fence);
    const value = await runtimeMutation(
      sessionId,
      'agentSession.queuedMessageUpdate',
      {
        messageId,
        expectedBodyFingerprint: queuedMessageFingerprint(sessionId, body),
        text: nextText,
        ...(Array.isArray(body.skills) && body.skills.length > 0
          ? { skills: body.skills }
          : {}),
      },
      Number.isFinite(fence) && fence > 0 ? fence : undefined,
    );
    const status = asText(value.status);
    if (status === 'gone' || status === 'changed' || status === 'not-editable') {
      return {
        ok: false,
        error:
          status === 'gone'
            ? 'This queued message was already sent.'
            : status === 'changed'
              ? 'The queued message changed. Try again.'
              : 'This queued message cannot be edited.',
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not edit the queued message.',
    };
  }
}

export type OrcaPromptAnswer = {
  questionId: string;
  optionIds: string[];
  other?: string;
};

export type OrcaPromptResponse = {
  kind: 'question' | 'approval';
  itemId: string;
  expectedRevision: number;
  optionId?: string;
  answers?: OrcaPromptAnswer[];
  feedback?: string;
};

export async function respondToOrcaPrompt(
  sessionId: string,
  input: OrcaPromptResponse,
  environment?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      ok: false,
      error: 'Answering prompts is only available for local Orca agents.',
    };
  }
  const method =
    input.kind === 'approval'
      ? 'agentSession.respondToApproval'
      : 'agentSession.respondToQuestion';
  const fingerprintMethod =
    input.kind === 'approval'
      ? 'agentSession.respondTo:approval'
      : 'agentSession.respondTo:question';
  const fields: RuntimeRecord = {
    itemId: input.itemId,
    expectedRevision: input.expectedRevision,
  };
  if (input.optionId) fields.optionId = input.optionId;
  if (input.answers) fields.answers = input.answers;
  if (input.feedback) fields.feedback = input.feedback;
  try {
    await runtimeMutation(
      sessionId,
      method,
      fields,
      undefined,
      fingerprintMethod,
    );
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not answer the prompt.',
    };
  }
}

export async function resumeOrcaQueue(
  sessionId: string,
  environment?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isLocalOrcaEnvironment(environment)) {
    return {
      ok: false,
      error: 'Queue changes are only available for local Orca agents.',
    };
  }
  try {
    const value = await runtimeMutation(
      sessionId,
      'agentSession.queuedMessagesResume',
      {},
    );
    return { ok: value.resumed !== false };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not resume the queued messages.',
    };
  }
}
