import { useState, type FormEvent } from 'react';
import { api, type User } from './api.ts';
import { Leaf } from './Leaf.tsx';
import { draftOf, ProfileFields, toBody } from './ProfileFields.tsx';

export function Auth({ onUser }: { onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState(draftOf());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = mode === 'login' ? { email, password } : { name, email, password, profile: toBody(profile) };
      onUser((await api(`/auth/${mode}`, 'POST', body)).user);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const demo = async () => {
    setBusy(true);
    setError('');
    try { onUser((await api('/auth/demo', 'POST', {})).user); } catch (err: any) { setError(err.message); setBusy(false); }
  };

  return (
    <main className="auth">
      <section className="auth-pitch">
        <Leaf />
        <p className="logo">twiggy</p>
        <h1>Say what you feel like eating. Genie finds it and checks it is safe for you.</h1>
        <div className="sample" aria-label="Example conversation">
          <p className="bubble mine">kuch teekha under ₹300, no peanuts</p>
          <p className="bubble">1 × Mysore Masala Dosa from Sweet Corner 85: ₹272, about 20 minutes. Shall I place it?</p>
          <p className="bubble mine">haan</p>
        </div>
        <div className="demo">
          <button className="btn btn-yes" disabled={busy} onClick={demo}>Try the demo</button>
          <p>No account needed. You start as a vegetarian in Bengaluru with a peanut allergy.</p>
        </div>
      </section>
      <form className="auth-form" onSubmit={submit}>
        <h2>{mode === 'signup' ? 'Create your account' : 'Log in'}</h2>
        {mode === 'signup' && <label className="field">Name<input required value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} /></label>}
        <label className="field">Email<input required type="email" value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="field">Password
          <input required type="password" minLength={mode === 'signup' ? 8 : undefined} value={password} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} onChange={(e) => setPassword(e.target.value)} />
          {mode === 'signup' && <span className="hint">At least 8 characters</span>}
        </label>
        {mode === 'signup' && <ProfileFields value={profile} onChange={setProfile} />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn btn-main" disabled={busy}>{mode === 'signup' ? 'Create account' : 'Log in'}</button>
        <p className="switch">
          {mode === 'signup' ? 'Already have an account?' : 'New to Twiggy?'}{' '}
          <button type="button" className="link" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setError(''); }}>{mode === 'signup' ? 'Log in' : 'Create an account'}</button>
        </p>
      </form>
    </main>
  );
}
