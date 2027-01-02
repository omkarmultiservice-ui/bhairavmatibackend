'use client';

import { FormEvent, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

export default function LoginPage() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const search = useSearchParams();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Login failed.');
      const next = search.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f4f6fa', fontFamily: 'Arial, sans-serif' }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 400, background: '#fff', padding: 32, borderRadius: 14, boxShadow: '0 12px 40px rgba(20,30,50,.10)' }}>
        <h1 style={{ margin: '0 0 8px', fontSize: 27, color: '#172033' }}>BhairavMati Analytics</h1>
        <p style={{ margin: '0 0 26px', color: '#667085' }}>Sign in to continue</p>
        <label style={{ display: 'block', fontSize: 14, marginBottom: 8 }}>Phone or email</label>
        <input value={identifier} onChange={e => setIdentifier(e.target.value)} autoComplete="username" required style={{ width: '100%', boxSizing: 'border-box', padding: 12, border: '1px solid #ccd2dc', borderRadius: 8, marginBottom: 18 }} />
        <label style={{ display: 'block', fontSize: 14, marginBottom: 8 }}>Password</label>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required style={{ width: '100%', boxSizing: 'border-box', padding: 12, border: '1px solid #ccd2dc', borderRadius: 8, marginBottom: 18 }} />
        {error && <p role="alert" style={{ color: '#b42318', fontSize: 14 }}>{error}</p>}
        <button disabled={busy} type="submit" style={{ width: '100%', padding: 13, border: 0, borderRadius: 8, background: '#182b52', color: '#fff', fontWeight: 600, cursor: busy ? 'wait' : 'pointer' }}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
