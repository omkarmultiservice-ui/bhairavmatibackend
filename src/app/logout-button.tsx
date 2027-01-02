'use client';

import { useRouter } from 'next/navigation';

export default function LogoutButton() {
  const router = useRouter();
  async function logout() {
    await fetch('/api/v1/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }
  return <button onClick={logout} style={{ padding: '10px 16px', border: 0, borderRadius: 8, background: '#182b52', color: '#fff', cursor: 'pointer' }}>Sign out</button>;
}
