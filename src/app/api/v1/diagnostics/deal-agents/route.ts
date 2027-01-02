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
    const selectExisting = (table: string, fields: string[]) =>
      fields.filter(column => has(table, column)).map(column => '`' + column + '`').join(', ');

    const dealFields = selectExisting('re_deals', ['id', 'deal_code', 'organization_id', 'primary_agent_id', 'assigned_employee_id', 'current_stage_id', 'operation_name']);
    const [dealRows] = await pool.execute<RowDataPacket[]>(
      'SELECT ' + dealFields + ' FROM re_deals WHERE id = ? LIMIT 1', [dealId]
    );
    const deal = dealRows[0] || null;
    const organizationId = Number(deal?.organization_id || 1);

    const [humanAgents] = schema.re_agents
      ? await pool.execute<RowDataPacket[]>(
          'SELECT id, organization_id, agent_code, full_name, agency_name, agent_type, specialization, agent_status, verification_status, assigned_employee_id FROM re_agents WHERE organization_id = ? ORDER BY id', [organizationId]
        )
      : [[] as RowDataPacket[]];
    const [employees] = schema.re_employees
      ? await pool.execute<RowDataPacket[]>(
          'SELECT id, organization_id, employee_code, full_name, designation, employment_status FROM re_employees WHERE organization_id = ? ORDER BY id', [organizationId]
        )
      : [[] as RowDataPacket[]];

    const [aiAgents] = schema.re_ai_agents
      ? await pool.execute<RowDataPacket[]>(
          'SELECT id, agent_code, agent_name, agent_level, reports_to_role, agent_type, responsibility, assigned_deal_id, status FROM re_ai_agents ORDER BY id'
        )
      : [[] as RowDataPacket[]];

    const [stageHistory] = schema.re_deal_stage_history && has('re_deal_stage_history', 'deal_id')
      ? await pool.execute<RowDataPacket[]>(
          'SELECT id, deal_id, from_stage_id, to_stage_id, responsible_agent_id, stage_entered_at, stage_exited_at, stage_completion_status, changed_at, change_reason FROM re_deal_stage_history WHERE deal_id = ? ORDER BY id', [dealId]
        )
      : [[] as RowDataPacket[]];

    const [dealAgentLinks] = schema.re_deal_agents && has('re_deal_agents', 'deal_id')
      ? await pool.execute<RowDataPacket[]>(
          'SELECT id, deal_id, agent_id, role, assigned_at FROM re_deal_agents WHERE deal_id = ? ORDER BY id', [dealId]
        )
      : [[] as RowDataPacket[]];

    return reply({
      success: true,
      deal,
      schema,
      human_agents_in_organization: humanAgents,
      employees_in_organization: employees,
      all_ai_agents: aiAgents,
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
