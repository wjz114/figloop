// Talks to the local FigLoop server. Everything it reads and writes ends up
// as plain files in the project's data folder.

async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

const query = params => new URLSearchParams(params).toString();

export const api = {
  views: () => request('/api/views'),
  /** Which introductions this person has seen. */
  guide: () => request('/api/guide'),
  /** Every project with its figures: what the sidebar shows. */
  tree: () => request('/api/tree'),
  state: project => request('/api/state?' + query({ project })),
  stamp: project => request('/api/stamp?' + query(project ? { project } : {})),
  inbox: (project, figure) => request('/api/inbox?' + query({ project, figure })),
  /** The figure's conversation with the AI tool the board can start. */
  assistant: (project, figure) => request('/api/assistant?' + query({ project, figure })),
  /** Models the tool offers, and the efforts that go with its default one. */
  assistantModels: tool => request('/api/assistant/models?' + query({ tool })),
  /** post('note.create', {...}) — actions are listed in figboard/server.py */
  post: (action, body) => request('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }),
};
