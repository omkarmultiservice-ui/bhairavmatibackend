import { NextRequest, NextResponse } from 'next/server';
import argon2 from 'argon2';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { createSession, SESSION_COOKIE, sessionCookieOptions } from '@/lib/auth-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type UserRow = RowDataPacket & {
  id: string;
  password_hash: string;
  role: string;
  account_status: string;
  must_change_password: number | boolean;
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const identifier = typeof body?.identifier === 'string' ? body.identifier.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!identifier || !password || identifier.length > 255 || password.length > 1024) {
      return NextResponse.json({ error: 'Enter your phone/email and password.' }, { status: 400 });
    }

    const [rows] = await pool.execute<UserRow[]>(
      'SELECT id, password_hash, role, account_status, must_change_password FROM users WHERE email = ? OR phone = ? LIMIT 1',
      [identifier, identifier],
    );
    const user = rows[0];
    if (!user || user.account_status !== 'Active') {
      return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });
    }

    let valid = false;
    try {
      const hashParts = user.password_hash.split(String.fromCharCode(36));
      valid = hashParts[1] === 'argon2id' &&
        await argon2.verify(user.password_hash, password, { type: argon2.argon2id });
    } catch {
      valid = false;
    }
    if (!valid) return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });

    const token = await createSession({
      id: user.id,
      role: user.role,
      mustChangePassword: Boolean(user.must_change_password),
    });
    const response = NextResponse.json({
      ok: true,
      user: { id: user.id, role: user.role, mustChangePassword: Boolean(user.must_change_password) },
    }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  } catch (error) {
    console.error('Login failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'Login service unavailable.' }, { status: 503 });
  }
}
) &&
        await argon2.verify(user.password_hash, password, { type: argon2.argon2id });
    } catch {
      valid = false;
    }
    if (!valid) return NextResponse.json({ error: 'Invalid credentials or inactive account.' }, { status: 401 });

    const token = await createSession({
      id: user.id,
      role: user.role,
      mustChangePassword: Boolean(user.must_change_password),
    });
    const response = NextResponse.json({
      ok: true,
      user: { id: user.id, role: user.role, mustChangePassword: Boolean(user.must_change_password) },
    }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  } catch (error) {
    console.error('Login failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'Login service unavailable.' }, { status: 503 });
  }
}
