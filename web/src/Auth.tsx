import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type User } from './api.ts';
import { Leaf } from './Leaf.tsx';
import { lean, Rise } from './motion.tsx';
import { draftOf, ProfileFields, toBody } from './ProfileFields.tsx';

const MEAL = ['Hyderabadi biryani', 'Masala dosa', 'Paneer butter masala', 'Idli sambar', 'Gulab jamun'].map((name) => ({ key: name, name }));

export function Auth({ onUser }: { onUser: (u: User) => void }) {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState(draftOf());
  const [error, setError] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);

  // Move screen readers and the keyboard to the new step.
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else heading.current?.focus(); }, [step]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'signup' && step === 1) { setError(''); setStep(2); return; }
    setBusy(true);
    setError('');
    try {
      const body = mode === 'login' ? { email, password } : { name, email, password, profile: toBody(profile) };
      onUser((await api(`/auth/${mode}`, 'POST', body)).user);
    } catch (err: any) {
      setError(err.message);
      if (/email|password|name/i.test(err.message)) setStep(1); // take them to the field that needs fixing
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
      <section className="auth-pitch" onPointerMove={lean}>
        <Leaf dishes={MEAL} />
        <p className="logo" translate="no">twiggy</p>
        <Rise text="Say your craving. Genie keeps it safe." />
        <div className="demo">
          <button className="btn btn-main" disabled={busy} onClick={demo}>Try the demo</button>
          <p>No account needed. You play a vegetarian with a peanut allergy.</p>
        </div>
        <div className="sample" aria-label="Example conversation">
          <p className="bubble mine">kuch teekha under ₹300, no peanuts</p>
          <p className="bubble">1 × Mysore Masala Dosa from Sweet Corner 85: ₹272, about 20 minutes. Shall I place it?</p>
          <p className="bubble mine">haan</p>
        </div>
      </section>
      <form className="auth-form" onSubmit={submit}>
        {mode === 'signup' && <p className="hint">Step {step} of 2</p>}
        <h2 ref={heading} tabIndex={-1}>{mode === 'login' ? 'Log in' : step === 1 ? 'Create your account' : 'What suits you?'}</h2>
        {mode === 'login' || step === 1 ? (
          <>
            {mode === 'signup' && <label className="field">Name<input required name="name" value={name} autoComplete="name" onChange={(e) => setName(e.target.value)} /></label>}
            <label className="field">Email<input required type="email" name="email" spellCheck={false} value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="field">Password
              <input required type="password" name="password" minLength={mode === 'signup' ? 8 : undefined} value={password} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} onChange={(e) => setPassword(e.target.value)} />
              {mode === 'signup' && <span className="hint">At least 8 characters</span>}
            </label>
          </>
        ) : <ProfileFields value={profile} onChange={setProfile} />}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button className="btn btn-main" disabled={busy}>{mode === 'login' ? 'Log in' : step === 1 ? 'Next: what you eat' : 'Create account'}</button>
          {mode === 'signup' && step === 2 && <button type="button" className="link" onClick={() => setStep(1)}>Back</button>}
        </div>
        <p className="switch">
          {mode === 'signup' ? 'Already have an account?' : 'New to Twiggy?'}{' '}
          <button type="button" className="link" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setStep(1); setError(''); }}>{mode === 'signup' ? 'Log in' : 'Create an account'}</button>
        </p>
        <p className="fine"><a href="/photos">Photo credits</a></p>
      </form>
    </main>
  );
}
