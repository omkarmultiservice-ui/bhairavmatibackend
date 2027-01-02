import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const auth = guard(req);
  if (auth) return auth;

  try {
    const [rows] = await pool.execute<RowDataPacket[]>(`
      SELECT
        a.id,
        a.agent_code,
        a.agent_name,
        a.agent_level,
        a.reports_to_role,
        a.agent_type,
        a.responsibility,
        a.instructions,
        a.assigned_deal_id,
        d.deal_code AS assigned_deal_code,
        a.status,
        a.created_at,
        a.updated_at
      FROM re_ai_agents AS a
      LEFT JOIN re_deals AS d
        ON d.id = a.assigned_deal_id
       AND d.deleted_at IS NULL
      ORDER BY a.id ASC
    `);

    return reply({ data: rows });
  } catch (error) {
    return fail(error);
  }
}
