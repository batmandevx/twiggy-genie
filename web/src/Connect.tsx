import { useEffect, useState } from 'react';
import { api, type User } from './api.ts';

/** Where an assistant sends the user to allow access. */
export function Connect({ request, user }: { request: string; user: User }) {
  const [info, setInfo] = useState<{ client: string; destination: string } | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => { api(`/oauth/request?id=${encodeURIComponent(request)}`).then(setInfo).catch((e) => setError(e.message)); }, [request]);
  const decide = async (allow: boolean) => {
    setDone(true);
    try { location.href = (await api('/oauth/decide', 'POST', { id: request, allow })).redirect; } catch (e: any) { setError(e.message); }
  };
  return (
    <main className="page">
      <p className="logo" translate="no">twiggy</p>
      {error && <p className="error" role="alert">{error}</p>}
      {info && !error && (
        <>
          <h1>Let {info.client} order food for you?</h1>
          <p>You are signed in as {user.name}. You will be sent back to <b>{info.destination}</b>. Only continue if you started this from an assistant you use.</p>
          <div className="powers">
          <section>
          <h2>It can</h2>
          <ul className="plain">
            <li>Search restaurants, fill your cart and place orders</li>
            <li>See and cancel your orders, and see your delivery address and usual budget</li>
          </ul>
          </section>
          <section>
          <h2>It cannot</h2>
          <ul className="plain">
            <li>Add food that breaks your diet or allergies</li>
            <li>Change your profile or address</li>
          </ul>
          </section>
          </div>
          <p>Your assistant should show you each order and wait for your yes. You can remove its access under Profile and keys.</p>
          <div className="row">
            <button className="btn btn-main" disabled={done} onClick={() => decide(true)}>Allow</button>
            <button className="btn" disabled={done} onClick={() => decide(false)}>Do not allow</button>
          </div>
        </>
      )}
    </main>
  );
}
