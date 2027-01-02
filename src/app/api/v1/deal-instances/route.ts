import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function daysBetween(start: unknown, end: unknown): number | null {
  const a = iso(start), b = iso(end);
  if (!a || !b) return null;
  return Math.max(0, Math.floor((Date.parse(b) - Date.parse(a)) / 86400000));
}
function stageKey(value: unknown): string {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function findStageAiAgent(stageName: unknown, agents: RowDataPacket[]) {
  const key = stageKey(stageName);
  const aliases: Record<string, string[]> = {
    qualification: ['qualification', 'qualify'],
    sitevisit: ['sitevisit', 'propertyvisit', 'visit'],
    propertyvisit: ['sitevisit', 'propertyvisit', 'visit'],
    negotiation: ['negotiation', 'negotiate'],
    agreement: ['agreement', 'documentation']
  };
  const keys = aliases[key] || (key ? [key] : []);
  return agents.find((agent) => {
    const values = [agent.agent_name, agent.agent_type, agent.agent_level, agent.responsibility]
      .map(stageKey);
    return keys.some((candidate) => values.some((value) => value.includes(candidate)));
  }) || null;
}

/** Read-only deal-instance analytics, including the human Admin and AI workforce. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const dealType = String(params.get('deal_type') || '').trim().toUpperCase();
  const status = String(params.get('status') || '').trim().toUpperCase();
  const dealIdRaw = params.get('deal_id');
  const limit = params.has('limit') ? Number(params.get('limit')) : 100;
  const offset = params.has('offset') ? Number(params.get('offset')) : 0;

  if (dealType && !['SALE', 'RENTAL'].includes(dealType))
    return reply({ success: false, error: 'deal_type must be SALE or RENTAL' }, 400);
  if (status && !['OPEN', 'COMPLETED', 'LOST', 'CANCELLED', 'ON_HOLD'].includes(status))
    return reply({ success: false, error: 'Invalid deal status' }, 400);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
    return reply({ success: false, error: 'limit must be an integer between 1 and 200' }, 400);
  if (!Number.isSafeInteger(offset) || offset < 0)
    return reply({ success: false, error: 'offset must be a non-negative integer' }, 400);
  if (dealIdRaw !== null && (!/^\d+$/.test(dealIdRaw) || Number(dealIdRaw) < 1))
    return reply({ success: false, error: 'deal_id must be a positive integer' }, 400);

  try {
    const filters = [
      ...(dealType ? ['AND d.deal_type = ?'] : []),
      ...(status ? ['AND d.deal_status = ?'] : []),
      ...(dealIdRaw !== null ? ['AND d.id = ?'] : [])
    ].join(' ');
    const values = [
      1,
      ...(dealType ? [dealType] : []),
      ...(status ? [status] : []),
      ...(dealIdRaw !== null ? [Number(dealIdRaw)] : [])
    ];

    const [deals] = await pool.execute<RowDataPacket[]>(
      `SELECT d.id AS deal_id, d.deal_code, d.deal_type, d.deal_status,
              d.operation_name, d.property_id, d.primary_agent_id,
              d.assigned_employee_id, d.current_stage_id, d.opened_at,
              p.property_title AS property_name,
              s.stage_name AS current_stage_name
       FROM re_deals d
       LEFT JOIN re_properties p
         ON p.id = d.property_id
        AND (p.organization_id = d.organization_id OR p.organization_id IS NULL)
        AND p.deleted_at IS NULL
       LEFT JOIN re_deal_stages s
         ON s.id = d.current_stage_id AND s.deal_type = d.deal_type
       WHERE (d.organization_id = ? OR d.organization_id IS NULL)
         AND d.deleted_at IS NULL ${filters}
       ORDER BY d.id DESC LIMIT ${limit} OFFSET ${offset}`,
      values
    );

    const [adminRows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, organization_id, agent_code, full_name, agency_name,
              agent_type, specialization, agent_status, verification_status
       FROM re_agents
       WHERE organization_id = 1 AND deleted_at IS NULL
         AND (agent_code = 'AGENT-RAVI-001' OR full_name LIKE '%Ravindra%')
       ORDER BY CASE WHEN agent_code = 'AGENT-RAVI-001' THEN 0 ELSE 1 END, id
       LIMIT 1`
    );
    const admin = adminRows[0] ? { ...adminRows[0], display_role: 'Admin' } : null;

    const [aiAgents] = await pool.execute<RowDataPacket[]>(
      `SELECT id, agent_code, agent_name, agent_level, reports_to_role,
              agent_type, responsibility, assigned_deal_id, status
       FROM re_ai_agents
       ORDER BY id ASC`
    );
    const adminWorkforce = aiAgents.filter((agent) =>
      String(agent.reports_to_role || '').trim().toLowerCase() === 'admin'
    );

    const dealIds = deals.map((row) => Number(row.deal_id));
    const employeeIds = [...new Set(deals.map((row) => Number(row.assigned_employee_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0))];
    const employeesById = new Map<number, RowDataPacket>();
    if (employeeIds.length) {
      const marks = employeeIds.map(() => '?').join(',');
      const [employees] = await pool.execute<RowDataPacket[]>(
        `SELECT id, employee_code, full_name, designation, employment_status
         FROM re_employees WHERE id IN (${marks}) AND deleted_at IS NULL`,
        employeeIds
      );
      for (const employee of employees) employeesById.set(Number(employee.id), employee);
    }

    const historyByDeal = new Map<number, RowDataPacket[]>();
    if (dealIds.length) {
      const marks = dealIds.map(() => '?').join(',');
      const [history] = await pool.execute<RowDataPacket[]>(
        `SELECT h.id, h.deal_id, h.from_stage_id, h.to_stage_id,
                h.changed_by, h.change_reason, h.changed_at,
                h.stage_entered_at, h.stage_exited_at,
                h.calendar_days_spent, h.working_days_spent,
                h.responsible_agent_id, h.stage_completion_status,
                s.stage_name
         FROM re_deal_stage_history h
         INNER JOIN re_deals d ON d.id = h.deal_id
         LEFT JOIN re_deal_stages s ON s.id = h.to_stage_id AND s.deal_type = d.deal_type
         WHERE h.deal_id IN (${marks})
         ORDER BY h.deal_id, COALESCE(h.stage_entered_at, h.changed_at), h.id`,
        dealIds
      );
      for (const row of history) {
        const id = Number(row.deal_id);
        const rows = historyByDeal.get(id) || [];
        rows.push(row);
        historyByDeal.set(id, rows);
      }
    }

    const allHumanAgentIds = [...new Set(deals.map((row) => Number(row.primary_agent_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0))];
    const humanAgentsById = new Map<number, RowDataPacket>();
    if (allHumanAgentIds.length) {
      const marks = allHumanAgentIds.map(() => '?').join(',');
      const [agents] = await pool.execute<RowDataPacket[]>(
        `SELECT id, organization_id, agent_code, full_name, agency_name,
                agent_type, specialization, agent_status, verification_status
         FROM re_agents WHERE id IN (${marks}) AND deleted_at IS NULL`,
        allHumanAgentIds
      );
      for (const agent of agents) humanAgentsById.set(Number(agent.id), agent);
    }

    const data = deals.map((deal) => {
      const id = Number(deal.deal_id);
      const history = historyByDeal.get(id) || [];
      let currentIndex = -1;
      for (let i = history.length - 1; i >= 0; i--) {
        if (Number(history[i].to_stage_id) === Number(deal.current_stage_id)) {
          currentIndex = i;
          break;
        }
      }
      const pastRows = currentIndex >= 0 ? history.slice(0, currentIndex) : history.slice(0, -1);
      const employeeId = deal.assigned_employee_id == null ? null : Number(deal.assigned_employee_id);
      const employee = employeeId === null ? null : employeesById.get(employeeId) || null;
      const primaryAgentId = deal.primary_agent_id == null ? null : Number(deal.primary_agent_id);
      const primaryAgent = primaryAgentId === null ? null : humanAgentsById.get(primaryAgentId) || null;
      const current = currentIndex >= 0 ? history[currentIndex] : null;
      const currentStarted = current?.stage_entered_at ?? current?.changed_at ?? deal.opened_at;

      const pastStages = pastRows.map((entry, index) => {
        const next = pastRows[index + 1] || history[index + 1];
        const started = entry.stage_entered_at ?? entry.changed_at;
        const ended = entry.stage_exited_at ?? next?.stage_entered_at ?? next?.changed_at;
        return {
          history_id: Number(entry.id),
          stage_id: Number(entry.to_stage_id),
          stage_name: entry.stage_name ?? null,
          status: entry.stage_completion_status ?? null,
          started_at: iso(started),
          completed_at: iso(ended),
          calendar_days_spent: entry.calendar_days_spent == null ? daysBetween(started, ended) : Number(entry.calendar_days_spent),
          working_days_spent: entry.working_days_spent == null ? null : Number(entry.working_days_spent),
          responsible_agent_id: entry.responsible_agent_id == null ? null : Number(entry.responsible_agent_id),
          changed_by: entry.changed_by ?? null,
          change_reason: entry.change_reason ?? null
        };
      });

      return {
        deal_id: id,
        deal_code: deal.deal_code ?? null,
        deal_type: deal.deal_type ?? null,
        deal_status: deal.deal_status ?? null,
        deal_instance_name: deal.operation_name ?? deal.deal_code ?? null,
        deal_instance_code: deal.deal_code ?? null,
        primary_agent_id: primaryAgentId,
        primary_agent: primaryAgent,
        assigned_employee_id: employeeId,
        assigned_employee: employee,
        property_id: deal.property_id == null ? null : Number(deal.property_id),
        property_name: deal.property_name ?? null,
        past_stages: pastStages,
        current_in_progress_stage: {
          stage_id: deal.current_stage_id == null ? null : Number(deal.current_stage_id),
          stage_name: deal.current_stage_name ?? null,
          status: current?.stage_completion_status ?? 'IN_PROGRESS',
          started_at: iso(currentStarted),
          stage_exited_at: iso(current?.stage_exited_at),
          calendar_days_spent: current?.calendar_days_spent == null ? daysBetween(currentStarted, new Date()) : Number(current.calendar_days_spent),
          working_days_spent: current?.working_days_spent == null ? null : Number(current.working_days_spent),
          responsible_agent_id: current?.responsible_agent_id == null ? null : Number(current.responsible_agent_id),
          ai_agent: findStageAiAgent(deal.current_stage_name, aiAgents),
          days_ongoing: daysBetween(currentStarted, new Date())
        },
        ai_agents_assigned_to_deal: aiAgents.filter((agent) => Number(agent.assigned_deal_id) === id),
        milestones_achieved_till_now: [],
        supporting_documents_from_completed_stages: []
      };
    });

    return reply({
      success: true,
      data,
      workforce: { admin, ai_agents: aiAgents, ai_agents_reporting_to_admin: adminWorkforce },
      pagination: { limit, offset, returned: data.length },
      meta: {
        endpoint: 'deal-instances',
        organization_id: 1,
        read_only: true,
        filters: { deal_type: dealType || null, status: status || null, deal_id: dealIdRaw === null ? null : Number(dealIdRaw) }
      }
    });
  } catch (error) {
    console.error('Deal instances query failed:', error instanceof Error ? error.message : 'unknown');
    return reply({
      success: false,
      error: 'Deal instances query failed',
      detail: error instanceof Error ? error.message : String(error)
    }, 500);
  }
}
