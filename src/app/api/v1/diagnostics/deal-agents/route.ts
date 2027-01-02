import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('deal_id') || '';
  if (!/^\\d+$/.test(raw) || Number(raw) < 1) {
    return reply({ success: false, error: 'A positive deal_id is required' }, 400);
  }
  const dealId = Number(raw);
  try {
    const [columns] = await pool.execute<RowDataPacket[]>(
      'SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?, ?)',
      ['re_deals', 're_agents', 're_ai_agents', 're_deal_agents']
    );
    const schema: Record<string, string[]> = {};
    for (const row of columns) {
      const table = String(row.TABLE_NAME);
      (schema[table] ||= []).push(String(row.COLUMN_NAME));
    }
    const has = (table: string, column: string) => (schema[table] || []).includes(column);
    const [dealRows] = await pool.execute<RowDataPacket[]>(
      'SELECT id, deal_code, organization_id, primary_agent_id, assigned_employee_id FROM re_deals WHERE id = ? LIMIT 1',
      [dealId]
    );
    const deal = dealRows[0] || null;
    const ids = [...new Set([Number(deal?.primary_agent_id), 2].filter(n => Number.isSafeInteger(n) && n > 0))];
    const agents: RowDataPacket[] = [];
    if (schema.re_agents && ids.length) {
      const selected = ['id', 'organization_id', 'full_name', 'agent_code', 'agent_status', 'verification_status']
        .filter(c => has('re_agents', c)).map(c => '`' + c + '`').join(', ');
      if (selected) {
        const [rows] = await pool.execute<RowDataPacket[]>(
          'SELECT ' + selected + ' FROM re_agents WHERE id IN (' + ids.map(() => '?').join(',') + ')',
          ids
        );
        agents.push(...rows);
      }
    }
    const aiAgents: RowDataPacket[] = [];
    if (schema.re_ai_agents && has('re_ai_agents', 'assigned_deal_id')) {
      const selected = ['id', 'agent_code', 'agent_name', 'agent_level', 'agent_type', 'responsibility', 'assigned_deal_id', 'status']
        .filter(c => has('re_ai_agents', c)).map(c => '`' + c + '`').join(', ');
      const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT ' + selected + ' FROM re_ai_agents WHERE assigned_deal_id = ? ORDER BY id',
        [dealId]
      );
      aiAgents.push(...rows);
    }
    const dealAgentLinks: RowDataPacket[] = [];
    if (schema.re_deal_agents && has('re_deal_agents', 'deal_id')) {
      const selected = ['id', 'deal_id', 'agent_id', 'role', 'assigned_at']
        .filter(c => has('re_deal_agents', c)).map(c => '`' + c + '`').join(', ');
      const [rows] = await pool.execute<RowDataPacket[]>(
        'SELECT ' + selected + ' FROM re_deal_agents WHERE deal_id = ? ORDER BY id',
        [dealId]
      );
      dealAgentLinks.push(...rows);
    }
    return reply({
      success: true,
      deal,
      schema,
      human_agents_matching_primary_id: agents,
      ai_agents_assigned_to_deal: aiAgents,
      deal_agent_links: dealAgentLinks,
      note: 'Read-only diagnostic. No database records were changed.'
    });
  } catch (error) {
    return reply({ success: false, error: 'Deal agent diagnostic failed', detail: error instanceof Error ? error.message : String(error) }, 500);
  }
}
