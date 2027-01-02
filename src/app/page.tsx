import LogoutButton from './logout-button';

export default function HomePage() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f4f6fa', fontFamily: 'Arial, sans-serif' }}>
      <section style={{ maxWidth: 560, background: '#fff', padding: 36, borderRadius: 14, boxShadow: '0 12px 40px rgba(20,30,50,.10)' }}>
        <h1 style={{ color: '#172033' }}>BhairavMati Analytics</h1>
        <p style={{ color: '#667085' }}>You are signed in. The backend API gateway is active for this session.</p>
        <LogoutButton />
      </section>
    </main>
  );
}
