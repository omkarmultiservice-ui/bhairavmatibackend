import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';
export const runtime = 'nodejs';
export async function GET(req: NextRequest) {
  const denied = guard(req); if (denied) return denied;
  const dealType = String(req.nextUrl.searchParams.get('deal_type') || '').toUpperCase();
  if (!['SALE','RENTAL'].includes(dealType)) return reply({ error: 'deal_type must be SALE or RENTAL' }, 400);
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT id,deal_type,stage_code,stage_name,stage_order,is_terminal FROM re_deal_stages WHERE deal_type=? AND is_active=1 ORDER BY stage_order,id',
      [dealType]
    );
    return reply({ data: rows });
  } catch (error) { return fail(error); }
}
