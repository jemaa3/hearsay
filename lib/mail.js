// Email goes through AgentMail, which gives Hearsay its own address without needing a domain.
import { call } from './gateway.js';

let inbox;
function ourInbox() {
  inbox ??= (async () => {
    // A key made for one inbox can only use that inbox. Any other key gets an inbox of Hearsay's own.
    const key = await (await call('agentmail', '/v0/auth/me')).json();
    if (key.scope_type === 'inbox') return encodeURIComponent(key.scope_id);
    // The same client_id always returns the same inbox, so a restart never makes a second one.
    const made = await call('agentmail', '/v0/inboxes', { method: 'POST', json: { client_id: 'hearsay-v1', display_name: 'Hearsay' } });
    return encodeURIComponent((await made.json()).inbox_id);
  })().catch((e) => { inbox = null; throw e; });
  return inbox;
}

export async function sendMail({ to, subject, text }) {
  await call('agentmail', `/v0/inboxes/${await ourInbox()}/messages/send`, { method: 'POST', json: { to: [to], subject, text } });
}
