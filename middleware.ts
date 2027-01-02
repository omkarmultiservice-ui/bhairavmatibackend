import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';

const COOKIE = 'bm_session';

async function authenticated(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value;
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!token || !secret || new TextEncoder().encode(secret).length < 32) return false;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'] });
    return Boolean(payload.sub && typeof payload.role === 'string');
  } catch {
    return false;
  }
}

function isBrowserNavigation(req: NextRequest) {
  return req.headers.get('sec-fetch-mode') === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');
}

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isLogin = path === '/login' || path.startsWith('/_next/') || path === '/favicon.ico';
  const isLoginApi = path === '/api/v1/auth/login' || path === '/api/v1/auth/logout';

  if (isLogin || isLoginApi) return NextResponse.next();

  const valid = await authenticated(req);
  if (path.startsWith('/api/v1/')) {
    if (valid) return NextResponse.next();
    if (isBrowserNavigation(req)) {
      const url = req.nextUrl.clone();
      url.pathname = '/login';
      url.search = '';
      url.searchParams.set('next', path);
      return NextResponse.redirect(url);
    }
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  if (path === '/') {
    const url = req.nextUrl.clone();
    if (valid) return NextResponse.next();
    url.pathname = '/login';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/', '/api/v1/:path*'] };
