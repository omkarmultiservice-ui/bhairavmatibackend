import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const denied = guard(req);
  if (denied) return denied;

  const dealType = String(req.nextUrl.searchParams.get('deal_type') || '').trim().toUpperCase();

  if (dealType !== 'SALE' && dealType !== 'RENTAL') {
    return reply({ error: 'deal_type must be SALE or RENTAL' }, 400);
  }

  // Table names are selected only from this fixed allowlist.
  const table = dealType === 'RENTAL' ? 'rental_deal_stages' : 're_deal_stages';

  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, ? AS deal_type, stage_code, stage_name, stage_order, is_terminal
       FROM ${table}
       WHERE is_active = 1
       ORDER BY stage_order ASC, id ASC`,
      [dealType]
    );

    return reply({ data: rows });
  } catch (error) {
    return fail(error);
  }
}
