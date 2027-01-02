import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { fail, reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function toIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function daysBetween(start: unknown, end: unknown): number | null {
  const startIso = toIso(start);
  const endIso = toIso(end);
  if (!startIso || !endIso) return null;
  return Math.max(0, Math.floor((Date.parse(endIso) - Date.parse(startIso)) / 86400000));
}

/**
 * Read-only deal instance endpoint. Authentication is temporarily disabled
 * and all records are scoped to the default organisation (1).
 */
export async function GET(req: NextRequest) {
  const organizationId = 1;
  const params = req.nextUrl.searchParams;
  const dealTypeParam = String(params.get('deal_type') || '').trim().toUpperCase();
  const statusParam = String(params.get('status') || '').trim().toUpperCase();

  if (dealTypeParam && !['SALE', 'RENTAL'].includes(dealTypeParam)) {
    return reply({ success: false, error: 'deal_type must be SALE or RENTAL' }, 400);
  }
  if (statusParam && !['OPEN', 'COMPLETED', 'LOST', 'CANCELLED'].includes(statusParam)) {
    return reply({ success: false, error: 'status must be OPEN, COMPLETED, LOST or CANCELLED' }, 400);
  }

  const dealIdParam = params.get('deal_id');
  const limitParam = params.get('limit');
  const offsetParam = params.get('offset');
  const limit = limitParam === null ? 100 : Number(limitParam);
  const offset = offsetParam === null ? 0 : Number(offsetParam);

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    return reply({ success: false, error: 'limit must be an integer between 1 and 200' }, 400);
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return reply({ success: false, error: 'offset must be a non-negative integer' }, 400);
  }
  if (dealIdParam !== null &&
      (!/^\d+$/.test(dealIdParam) || !Number.isSafeInteger(Number(dealIdParam)) || Number(dealIdParam) < 1)) {
    return reply({ success: false, error: 'deal_id must be a positive integer' }, 400);
  }

  try {
    const filters = [
      ...(dealTypeParam ? [' AND d.deal_type = ?'] : []),
      ...(statusParam ? [' AND d.deal_status = ?'] : []),
      ...(dealIdParam !== null ? [' AND d.id = ?'] : [])
    ].join('');
    const values = [
      organizationId,
      ...(dealTypeParam ? [dealTypeParam] : []),
      ...(statusParam ? [statusParam] : []),
      ...(dealIdParam !== null ? [Number(dealIdParam)] : [])
    ];

    const [deals] = await pool.execute<RowDataPacket[]>(
      `SELECT
         d.id AS deal_id,
         d.deal_code,
         d.deal_type,
         d.deal_status,
         d.operation_name,
         d.property_id,
         d.primary_agent_id,
         d.assigned_employee_id,
         d.current_stage_id,
         d.opened_at,
         p.property_title AS property_name,
         COALESCE(sale_stage.stage_name, rental_stage.stage_name) AS current_stage_name
       FROM re_deals d
       LEFT JOIN re_properties p
         ON p.id = d.property_id
        AND (p.organization_id = d.organization_id OR p.organization_id IS NULL)
        AND p.deleted_at IS NULL
       LEFT JOIN re_deal_stages sale_stage
         ON d.deal_type = 'SALE'
        AND sale_stage.id = d.current_stage_id
       LEFT JOIN rental_deal_stages rental_stage
         ON d.deal_type = 'RENTAL'
        AND rental_stage.id = d.current_stage_id
       WHERE d.organization_id = ?
         AND d.deleted_at IS NULL
         ${filters}
       ORDER BY d.id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      values
    );

    const dealIds = deals.map((deal) => Number(deal.deal_id));
    const employeeIds = [...new Set(deals
      .map((deal) => Number(deal.assigned_employee_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0))];
    const employeesById = new Map<number, RowDataPacket>();
    if (employeeIds.length > 0) {
      const placeholders = employeeIds.map(() => '?').join(', ');
      const [employees] = await pool.execute<RowDataPacket[]>(
        `SELECT id, employee_code, full_name, designation, phone, email, employment_status
         FROM re_employees
         WHERE id IN (${placeholders}) AND organization_id = ? AND deleted_at IS NULL`,
        [...employeeIds, organizationId]
      );
      for (const employee of employees) employeesById.set(Number(employee.id), employee);
    }

    const historyByDeal = new Map<number, RowDataPacket[]>();
    if (dealIds.length > 0) {
      const placeholders = dealIds.map(() => '?').join(', ');
      const [historyRows] = await pool.execute<RowDataPacket[]>(
        `SELECT
           h.id,
           h.deal_id,
           h.from_stage_id,
           h.to_stage_id,
           h.changed_by,
           h.change_reason,
           h.changed_at,
           h.stage_entered_at,
           h.stage_exited_at,
           h.calendar_days_spent,
           h.working_days_spent,
           h.responsible_agent_id,
           h.stage_completion_status,
           COALESCE(sale_stage.stage_name, rental_stage.stage_name) AS stage_name
         FROM re_deal_stage_history h
         INNER JOIN re_deals d
           ON d.id = h.deal_id
          AND d.organization_id = ?
          AND d.deleted_at IS NULL
         LEFT JOIN re_deal_stages sale_stage
           ON d.deal_type = 'SALE'
          AND sale_stage.id = h.to_stage_id
         LEFT JOIN rental_deal_stages rental_stage
           ON d.deal_type = 'RENTAL'
          AND rental_stage.id = h.to_stage_id
         WHERE h.deal_id IN (${placeholders})
         ORDER BY h.deal_id ASC, COALESCE(h.stage_entered_at, h.changed_at) ASC, h.id ASC`,
        [organizationId, ...dealIds]
      );

      for (const row of historyRows) {
        const id = Number(row.deal_id);
        const rows = historyByDeal.get(id) || [];
        rows.push(row);
        historyByDeal.set(id, rows);
      }
    }

    // Resolve both the deal's primary agent and each stage's responsible agent.
    const allAgentIds = new Set<number>();
    for (const deal of deals) {
      const id = Number(deal.primary_agent_id);
      if (Number.isSafeInteger(id) && id > 0) allAgentIds.add(id);
    }
    for (const rows of historyByDeal.values()) {
      for (const row of rows) {
        const id = Number(row.responsible_agent_id);
        if (Number.isSafeInteger(id) && id > 0) allAgentIds.add(id);
      }
    }
    const agentsById = new Map<number, RowDataPacket>();
    if (allAgentIds.size > 0) {
      const ids = [...allAgentIds];
      const placeholders = ids.map(() => '?').join(', ');
      const [agents] = await pool.execute<RowDataPacket[]>(
        `SELECT * FROM re_agents WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
        ids
      );
      for (const agent of agents) agentsById.set(Number(agent.id), agent);
    }

    // AI workflow agents are stored separately from human property agents.
    // They are linked to a deal through re_ai_agents.assigned_deal_id.
    const aiAgentsByDeal = new Map<number, RowDataPacket[]>();
    if (dealIds.length > 0) {
      const placeholders = dealIds.map(() => '?').join(', ');
      const [aiAgents] = await pool.execute<RowDataPacket[]>(
        `SELECT id, agent_code, agent_name, agent_level, agent_type, responsibility, assigned_deal_id, status
         FROM re_ai_agents
         WHERE assigned_deal_id IN (${placeholders})
         ORDER BY id ASC`,
        dealIds
      );
      for (const agent of aiAgents) {
        const id = Number(agent.assigned_deal_id);
        const rows = aiAgentsByDeal.get(id) || [];
        rows.push(agent);
        aiAgentsByDeal.set(id, rows);
      }
    }

    const data = deals.map((deal) => {
      const dealId = Number(deal.deal_id);
      const history = historyByDeal.get(dealId) || [];
      let currentIndex = -1;
      for (let i = history.length - 1; i >= 0; i -= 1) {
        if (Number(history[i].to_stage_id) === Number(deal.current_stage_id)) {
          currentIndex = i;
          break;
        }
      }

      const pastHistory = currentIndex >= 0
        ? history.slice(0, currentIndex)
        : history.slice(0, Math.max(0, history.length - 1));

      const pastStages = pastHistory.map((entry) => {
        const index = history.indexOf(entry);
        const nextEntry = history[index + 1];
        return {
          history_id: Number(entry.id),
          stage_id: entry.to_stage_id === null ? null : Number(entry.to_stage_id),
          stage_name: entry.stage_name ?? null,
          status: entry.stage_completion_status ?? null,
          started_at: toIso(entry.stage_entered_at ?? entry.changed_at),
          completed_at: toIso(entry.stage_exited_at ?? nextEntry?.stage_entered_at ?? nextEntry?.changed_at),
          calendar_days_spent: entry.calendar_days_spent === null ? daysBetween(entry.stage_entered_at ?? entry.changed_at, entry.stage_exited_at ?? nextEntry?.changed_at) : Number(entry.calendar_days_spent),
          working_days_spent: entry.working_days_spent === null ? null : Number(entry.working_days_spent),
          responsible_agent_id: entry.responsible_agent_id === null ? null : Number(entry.responsible_agent_id),
          responsible_agent: entry.responsible_agent_id === null ? null : agentsById.get(Number(entry.responsible_agent_id)) ?? null,
          ai_agent: findStageAiAgent(entry.stage_name),
          assigned_employee_id: assignedEmployeeId,
          assigned_employee: assignedEmployee,
          changed_by: entry.changed_by ?? null,
          change_reason: entry.change_reason ?? null
        };
      });

      const currentEntry = currentIndex >= 0 ? history[currentIndex] : null;
      const currentStartedAt = currentEntry?.stage_entered_at ?? currentEntry?.changed_at ?? deal.opened_at;
      const primaryAgentId = deal.primary_agent_id === null ? null : Number(deal.primary_agent_id);
      const primaryAgent = primaryAgentId === null ? null : agentsById.get(primaryAgentId) ?? null;
      const assignedEmployeeId = deal.assigned_employee_id === null ? null : Number(deal.assigned_employee_id);
      const assignedEmployee = assignedEmployeeId === null ? null : employeesById.get(assignedEmployeeId) ?? null;
      const dealAiAgents = aiAgentsByDeal.get(dealId) || [];
      const findStageAiAgent = (stageName: unknown) => {
        const stage = String(stageName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!stage) return null;
        const aliases: Record<string, string[]> = {
          qualification: ['qualification', 'qualify'],
          sitevisit: ['sitevisit', 'propertyvisit', 'visit'],
          propertyvisit: ['sitevisit', 'propertyvisit', 'visit'],
          negotiation: ['negotiation', 'negotiate']
        };
        const keys = aliases[stage] || [stage];
        return dealAiAgents.find((agent) => {
          const searchable = [agent.agent_name, agent.agent_type, agent.agent_level, agent.responsibility]
            .map((value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
          return keys.some((key) => searchable.some((value) => value.includes(key)));
        }) || null;
      };

      return {
        deal_id: dealId,
        deal_code: deal.deal_code ?? null,
        deal_type: deal.deal_type ?? null,
        deal_status: deal.deal_status ?? null,
        operation_name: deal.operation_name ?? null,
        deal_instance_name: deal.operation_name ?? null,
        name: deal.operation_name ?? deal.deal_code ?? null,
        deal_instance_code: deal.deal_code ?? null,
        agent_id: primaryAgentId,
        agent: primaryAgent,
        assigned_employee_id: assignedEmployeeId,
        assigned_employee: assignedEmployee,
        ai_agents: dealAiAgents,
        property_id: deal.property_id === null ? null : Number(deal.property_id),
        property_name: deal.property_name ?? null,
        past_stages: pastStages,
        current_in_progress_stage: {
          stage_id: deal.current_stage_id === null ? null : Number(deal.current_stage_id),
          stage_name: deal.current_stage_name ?? null,
          status: currentEntry?.stage_completion_status ?? (currentEntry ? null : null),
          started_at: toIso(currentStartedAt),
          stage_exited_at: toIso(currentEntry?.stage_exited_at),
          calendar_days_spent: currentEntry?.calendar_days_spent === null || currentEntry?.calendar_days_spent === undefined ? null : Number(currentEntry.calendar_days_spent),
          working_days_spent: currentEntry?.working_days_spent === null || currentEntry?.working_days_spent === undefined ? null : Number(currentEntry.working_days_spent),
          responsible_agent_id: currentEntry?.responsible_agent_id === null || currentEntry?.responsible_agent_id === undefined ? null : Number(currentEntry.responsible_agent_id),
          responsible_agent: currentEntry?.responsible_agent_id === null || currentEntry?.responsible_agent_id === undefined ? null : agentsById.get(Number(currentEntry.responsible_agent_id)) ?? null,
          ai_agent: findStageAiAgent(deal.current_stage_name),
          assigned_employee_id: assignedEmployeeId,
          assigned_employee: assignedEmployee,
          days_ongoing: daysBetween(currentStartedAt, new Date())
        },
        supporting_documents_from_completed_stages: [],
        milestones_achieved_till_now: [],
        days_to_completion: null,
        chances_to_complete_success: null,
        chances_of_lost: null
      };
    });

    return reply({
      success: true,
      data,
      pagination: { limit, offset, returned: data.length },
      meta: {
        endpoint: 'deal-instances',
        organization_id: organizationId,
        authentication: 'not_required_phase_1',
        read_only: true,
        filters: { deal_type: dealTypeParam || null, status: statusParam || null, deal_id: dealIdParam === null ? null : Number(dealIdParam) }
      }
    });
  } catch (error) {
    console.error('Public deal instances request failed:', error instanceof Error ? error.message : 'unknown');
    return reply({ success: false, error: 'Deal instances query failed', detail: error instanceof Error ? error.message : String(error) }, 500);
  }
}
