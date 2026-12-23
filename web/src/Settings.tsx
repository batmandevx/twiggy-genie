import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type User } from './api.ts';
import { draftOf, ProfileFields, toBody } from './ProfileFields.tsx';

export function Settings({ user, onUser, onClose }: { user: User; onUser: (u: User) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(draftOf(user));
  const [note, setNote] = useState('');
  const [tokens, setTokens] = useState<{ id: string; label: string; expires_at: string }[]>([]);
  const [fresh, setFresh] = useState('');
  const url = `${location.origin}/mcp`;
  const config = JSON.stringify({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization:Bearer ${fresh || 'YOUR_KEY'}`] } } }, null, 2);

  const load = () => api('/tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  useEffect(() => { dialog.current?.showModal(); void load(); }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try { onUser((await api('/profile', 'PUT', toBody(draft))).user); setNote('Profile saved.'); } catch (err: any) { setNote(err.message); }
  };
  const create = async () => { try { setFresh((await api('/tokens', 'POST', { label: 'My assistant' })).token); await load(); } catch (err: any) { setNote(err.message); } };
  const remove = async (id: string) => { await api(`/tokens/${id}`, 'DELETE').catch((err) => setNote(err.message)); await load(); };

  return (
    <dialog ref={dialog} className="settings" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="settings-body">
        <header><h2>Your profile</h2><button className="link" onClick={() => dialog.current?.close()}>Close</button></header>
        <form onSubmit={save}>
          <ProfileFields value={draft} onChange={(d) => { setDraft(d); setNote(''); }} />
          <div className="row"><button className="btn btn-main">Save profile</button><span role="status">{note}</span></div>
        </form>
        <h2>Order from Claude, Cursor or another assistant</h2>
        <p>Add this address as a custom connector in your assistant and sign in when it asks. It follows the same diet, allergy and confirmation rules as Genie.</p>
        <p><code>{url}</code></p>
        <p>If your assistant only accepts a config file, create a key and use this:</p>
        <div className="row"><button className="btn" onClick={create}>Create key</button></div>
        {fresh && <p className="hint">Copy it now. It is shown only once.</p>}
        <pre tabIndex={0}>{config}</pre>
        {tokens.length > 0 && (
          <ul className="keys">
            {tokens.map((t) => <li key={t.id}><span>{t.label}, works until {new Date(t.expires_at).toLocaleDateString('en-IN')}</span><button className="link" onClick={() => remove(t.id)}>Remove access</button></li>)}
          </ul>
        )}
      </div>
    </dialog>
  );
}
