import http from 'node:http';

const now = Date.now();
const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
const dateOnly = (daysFromNow) =>
  new Date(now + daysFromNow * 86_400_000).toISOString().slice(0, 10);

const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text }],
    },
  ],
});

const SPRINTS = [
  { id: 1, name: 'ABC Sprint 24', state: 'active' },
  { id: 2, name: 'ABC Sprint 25', state: 'future' },
  { id: 3, name: 'OPS Sprint 8', state: 'active' },
];

const USERS = [
  { accountId: 'demo-account', displayName: 'Demo User', emailAddress: 'demo@example.com' },
  { accountId: 'ana-account', displayName: 'Ana', emailAddress: 'ana@example.com' },
  { accountId: 'bruno-account', displayName: 'Bruno', emailAddress: 'bruno@example.com' },
  { accountId: 'octo-account', displayName: 'Octo Cat', emailAddress: 'octo@example.com' },
];

const userAccount = (name) =>
  USERS.find((user) => user.displayName === name)?.accountId ?? 'demo-account';

const issue = (key, summary, type, status, category, priority, project, assignee, reporter, minutesAgo, due) => ({
  key,
  fields: {
    summary,
    description: adf(
      `${summary}\n\nDemo description for ${key}. This content comes from the fake Jira API and supports **basic formatting**.`,
    ),
    status: { name: status, statusCategory: { key: category } },
    priority: { name: priority },
    issuetype: { name: type },
    project: { key: project, name: project },
    assignee: { displayName: assignee, accountId: userAccount(assignee) },
    reporter: { displayName: reporter, accountId: userAccount(reporter) },
    updated: iso(minutesAgo),
    created: iso(minutesAgo + 5000),
    duedate: due,
    labels: ['demo', project.toLowerCase()],
    components: [{ name: 'Backend' }],
    customfield_10016: key === 'ABC-142' ? 5 : key === 'ABC-138' ? 3 : 8,
    customfield_10020: [project === 'OPS' ? SPRINTS[2] : SPRINTS[0]],
    timetracking: { originalEstimate: '3h', remainingEstimate: '2h' },
  },
});

const COMMENTS = {
  'ABC-142': [
    {
      id: 'c-142-2',
      author: { displayName: 'Ana', accountId: 'ana-account' },
      body: adf('Confirmed on staging. The redirect keeps the original host.'),
      created: iso(15),
      updated: iso(15),
    },
    {
      id: 'c-142-1',
      author: { displayName: 'Demo User', accountId: 'demo-account' },
      body: adf('I can reproduce it when the session cookie is missing.'),
      created: iso(45),
      updated: iso(45),
    },
  ],
  'ABC-138': [
    {
      id: 'c-138-1',
      author: { displayName: 'Ana', accountId: 'ana-account' },
      body: adf('Please include actor, action, target and timestamp.'),
      created: iso(90),
      updated: iso(90),
    },
  ],
  'OPS-77': [
    {
      id: 'c-77-1',
      author: { displayName: 'Bruno', accountId: 'bruno-account' },
      body: adf('Waiting for the maintenance window on Thursday.'),
      created: iso(50),
      updated: iso(50),
    },
  ],
};

const FIELDS = [
  { id: 'summary', name: 'Summary', schema: { type: 'string' } },
  { id: 'description', name: 'Description', schema: { type: 'doc' } },
  { id: 'status', name: 'Status', schema: { type: 'status' } },
  { id: 'assignee', name: 'Assignee', schema: { type: 'user' } },
  { id: 'reporter', name: 'Reporter', schema: { type: 'user' } },
  {
    id: 'customfield_10016',
    name: 'Story Points',
    schema: { type: 'number', custom: 'float' },
  },
  {
    id: 'customfield_10020',
    name: 'Sprint',
    schema: { type: 'array', items: 'string', custom: 'sprint' },
  },
  { id: 'timetracking', name: 'Time tracking', schema: { type: 'timetracking' } },
];

const EDIT_META = {
  fields: {
    assignee: { name: 'Assignee', operations: ['set'], schema: { type: 'user' } },
    customfield_10016: {
      name: 'Story Points',
      operations: ['set'],
      schema: { type: 'number' },
    },
    customfield_10020: {
      name: 'Sprint',
      operations: ['set'],
      schema: { type: 'array', items: 'string' },
      allowedValues: SPRINTS,
    },
    timetracking: { name: 'Time tracking', operations: ['set'] },
  },
};

const assigned = [
  issue(
    'ABC-142',
    'Fix login redirect loop',
    'Bug',
    'In Progress',
    'indeterminate',
    'High',
    'ABC',
    'Demo User',
    'Ana',
    30,
    dateOnly(-1),
  ),
  issue(
    'ABC-138',
    'Add audit log',
    'Story',
    'To Do',
    'new',
    'Medium',
    'ABC',
    'Demo User',
    'Ana',
    120,
    dateOnly(5),
  ),
];

const reported = [
  issue(
    'OPS-77',
    'Upgrade Postgres 16',
    'Task',
    'In Review',
    'indeterminate',
    'Highest',
    'OPS',
    'Bruno',
    'Demo User',
    60,
    dateOnly(3),
  ),
  issue(
    'ABC-150',
    'Docs for API',
    'Task',
    'To Do',
    'new',
    'Low',
    'ABC',
    'Demo User',
    'Demo User',
    240,
    null,
  ),
];

const TRANSITIONS = {
  'To Do': [
    { id: '11', name: 'Start progress', to: 'In Progress', category: 'indeterminate' },
    {
      id: '31',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  'In Progress': [
    { id: '21', name: 'Review', to: 'In Review', category: 'indeterminate' },
    { id: '12', name: 'Stop progress', to: 'To Do', category: 'new' },
    {
      id: '32',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  'In Review': [
    { id: '22', name: 'Back to progress', to: 'In Progress', category: 'indeterminate' },
    { id: '41', name: 'Back to To Do', to: 'To Do', category: 'new' },
    {
      id: '33',
      name: 'Done',
      to: 'Done',
      category: 'done',
      fields: {
        resolution: {
          required: true,
          name: 'Resolution',
          schema: { type: 'resolution', system: 'resolution' },
          allowedValues: [
            { id: '1', name: 'Fixed' },
            { id: '2', name: "Won't Do" },
          ],
        },
      },
    },
  ],
  Done: [{ id: '13', name: 'Reopen', to: 'To Do', category: 'new' }],
};

const transitionPayload = (transition) => ({
  id: transition.id,
  name: transition.name,
  to: {
    name: transition.to,
    statusCategory: { key: transition.category },
  },
  ...(transition.fields ? { fields: transition.fields } : {}),
});

const issueByKey = (key) =>
  [...assigned, ...reported].find((item) => item.key.toLowerCase() === key.toLowerCase());

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');

    if (url.pathname.endsWith('/field')) {
      return res.end(JSON.stringify(FIELDS));
    }

    if (url.pathname.endsWith('/user/assignable/search')) {
      return res.end(JSON.stringify(USERS));
    }

    if (url.pathname.endsWith('/myself')) {
      return res.end(
        JSON.stringify({
          displayName: 'Demo User',
          emailAddress: 'demo@example.com',
          accountId: 'demo-account',
        }),
      );
    }

    const editMetaMatch = url.pathname.match(
      /^\/rest\/api\/\d+\/issue\/([^/]+)\/editmeta$/,
    );
    if (editMetaMatch) {
      const target = issueByKey(decodeURIComponent(editMetaMatch[1]));
      if (!target) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ errorMessages: ['Issue not found.'] }));
      }
      return res.end(JSON.stringify(EDIT_META));
    }

    const commentMatch = url.pathname.match(
      /^\/rest\/api\/\d+\/issue\/([^/]+)\/comment$/,
    );
    if (commentMatch) {
      const key = decodeURIComponent(commentMatch[1]).toUpperCase();
      return res.end(JSON.stringify({ comments: COMMENTS[key] ?? [], total: (COMMENTS[key] ?? []).length }));
    }

    const detailMatch = url.pathname.match(/^\/rest\/api\/\d+\/issue\/([^/]+)$/);
    if (detailMatch) {
      const target = issueByKey(decodeURIComponent(detailMatch[1]));
      if (!target) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ errorMessages: ['Issue not found.'] }));
      }
      if (req.method === 'GET') {
        return res.end(JSON.stringify(target));
      }
      if (req.method === 'PUT') {
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          // invalid body
        }
        const fields = payload.fields ?? {};
        if ('assignee' in fields) {
          if (fields.assignee === null) target.fields.assignee = null;
          else {
            const user = USERS.find(
              (item) => item.accountId === fields.assignee.accountId,
            ) ?? USERS[0];
            target.fields.assignee = {
              displayName: user.displayName,
              accountId: user.accountId,
            };
          }
        }
        if ('customfield_10016' in fields) {
          target.fields.customfield_10016 = fields.customfield_10016;
        }
        if ('customfield_10020' in fields) {
          const sprint = SPRINTS.find((item) => item.id === fields.customfield_10020);
          target.fields.customfield_10020 = sprint ? [sprint] : [];
        }
        if ('timetracking' in fields) {
          target.fields.timetracking = {
            ...target.fields.timetracking,
            ...(fields.timetracking?.originalEstimate !== undefined
              ? { originalEstimate: fields.timetracking.originalEstimate }
              : {}),
          };
        }
        target.fields.updated = iso(0);
        res.statusCode = 204;
        return res.end();
      }
    }

    const transitionMatch = url.pathname.match(
      /^\/rest\/api\/\d+\/issue\/([^/]+)\/transitions$/,
    );
    if (transitionMatch) {
      const issue = issueByKey(decodeURIComponent(transitionMatch[1]));
      if (!issue) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ errorMessages: ['Issue not found.'] }));
      }

      if (req.method === 'GET') {
        const transitions = TRANSITIONS[issue.fields.status.name] ?? [];
        return res.end(JSON.stringify({ transitions: transitions.map(transitionPayload) }));
      }

      if (req.method === 'POST') {
        let payload = {};
        try {
          payload = JSON.parse(body || '{}');
        } catch {
          // invalid body
        }
        const transitionId = String(payload.transition?.id ?? '');
        const transition = (TRANSITIONS[issue.fields.status.name] ?? []).find(
          (item) => item.id === transitionId,
        );
        if (!transition) {
          res.statusCode = 400;
          return res.end(JSON.stringify({ errorMessages: ['Transition not available.'] }));
        }
        for (const [fieldId, field] of Object.entries(transition.fields ?? {})) {
          if (field.required && !payload.fields?.[fieldId]) {
            res.statusCode = 400;
            return res.end(
              JSON.stringify({ errorMessages: [`${field.name} is required.`] }),
            );
          }
        }
        issue.fields.status = {
          name: transition.to,
          statusCategory: { key: transition.category },
        };
        issue.fields.updated = iso(0);
        res.statusCode = 204;
        return res.end();
      }
    }

    if (url.pathname.endsWith('/search/jql') || url.pathname.endsWith('/search')) {
      let jql = '';
      try {
        jql = String(JSON.parse(body).jql ?? '');
      } catch {
        // invalid body
      }
      const list = jql.includes('assignee = currentUser()') ? assigned : reported;
      const issues = list.filter(
        (item) => item.fields.status.statusCategory.key !== 'done',
      );
      return res.end(JSON.stringify({ issues, total: issues.length, isLast: true }));
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ errorMessages: [`fake Jira: no route ${url.pathname}`] }));
  });
});

const PORT = Number(process.env.DEMO_FAKE_PORT ?? 3996);
server.listen(PORT, '127.0.0.1', () =>
  console.log(`[demo] fake Jira listening on http://127.0.0.1:${PORT}`),
);
