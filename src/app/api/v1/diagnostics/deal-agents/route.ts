import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('deal_id') || '';
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    return reply({ success: false, error: 'A positive deal_id is required' }, 400);
  }
  const dealId = Number(raw);
  try {
    const tableNames = ['re_deals', 're_agents', 're_ai_agents', 're_deal_agents', 're_deal_stage_history', 're_employees'];
    const [columns] = await pool.execute<RowDataPacket[]>(
      'SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?, ?, ?, ?)',
      tableNames
    );
    const schema: Record<string, string[]> = {};
    for (const row of columns) {
      const table = String(row.TABLE_NAME);
      (schema[table] ||= []).push(String(row.COLUMN_NAME));
    }
    const has = (table: string, column: string) => (schema[table] || []).includes(column);
    const dealFields = ['id', 'deal_code', 'organization_id', 'primary_agent_id', 'assigned_employee_id', 'current_stage_id', 'operation_name']
      .filter(column => has('re_deals', column)).map(column => '`' + column + '`').join(', ');
    const [dealRows] = await pool.execute<RowDataPacket[]>(
      'SELECT ' + dealFields + ' FROM re_deals WHERE id = ? LIMIT 1', [dealId]
    );
    const deal = dealRows[0] || null;
    const organizationId = Number(deal?.organization_id || 1);

    const [humanAgents] = schema.re_agents
      ? await pool.execute<RowDataPacket[]>(
          'SELECT * FROM re_agents WHERE organization_id = ? AND deleted_at IS NULL ORDER BY id', [organizationId]
        )
      : [[] as RowDataPacket[]];
    const [employees] = schema.re_employees
      ? await pool.execute<RowDataPacket[]>(
          'SELECT * FROM re_employees WHERE organization_id = ? ORDER BY id', [organizationId]
        )
      : [[] as RowDataPacket[]];
    const [aiAgents] = schema.re_ai_agents
      ? await pool.execute<RowDataPacket[]>(
          'SELECT * FROM re_ai_agents ORDER BY id'
        )
      : [[] as RowDataPacket[]];
    const [stageHistory] = schema.re_deal_stage_history && has('re_deal_stage_history', 'deal_id')
      ? await pool.execute<RowDataPacket[]>(
          'SELECT * FROM re_deal_stage_history WHERE deal_id = ? ORDER BY id', [dealId]
        )
      : [[] as RowDataPacket[]];
    const [dealAgentLinks] = schema.re_deal_agents && has('re_deal_agents', 'deal_id')
      ? await pool.execute<RowDataPacket[]>(
          'SELECT * FROM re_deal_agents WHERE deal_id = ? ORDER BY id', [dealId]
        )
      : [[] as RowDataPacket[]];

    return reply({
      success: true,
      deal,
      schema,
      human_agents_in_organization: humanAgents,
      employees_in_organization: employees,
      all_ai_agents: aiAgents,
      ai_agents_reporting_to_admin: aiAgents.filter(agent => String(agent.reports_to_role || '').trim().toLowerCase() === 'admin'),
      stage_history_for_deal: stageHistory,
      deal_agent_links: dealAgentLinks,
      note: 'Read-only diagnostic. No database records were changed.'
    });
  } catch (error) {
    return reply({
      success: false,
      error: 'Deal agent diagnostic failed',
      detail: error instanceof Error ? error.message : String(error)
    }, 500);
  }
}
