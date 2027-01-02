import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { guard, org, reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function daysBetween(start: unknown, end: unknown): number | null {
  const a = iso(start);
  const b = iso(end);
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
    documentation: ['documentation', 'agreement', 'document'],
    agreement: ['agreement', 'documentation', 'document']
  };
  const candidates = aliases[key] || (key ? [key] : []);
  return agents.find((agent) => {
    const fields = [
      agent.agent_name,
      agent.agent_code,
      agent.agent_type,
      agent.agent_level,
      agent.responsibility
    ].map(stageKey);
    return candidates.some((candidate) =>
      fields.some((field) => field.includes(candidate))
    );
  }) || null;
}

/**
 * Read-only deal workflow analytics.
 * The stage-history query intentionally uses only columns defined by
 * 20270101_sale_rental_deal_workflow.sql.
 */
export async function GET(req: NextRequest) {
  const denied = guard(req);\n  if (denied) return denied;\n  const organizationId = org(req);\n  if (!organizationId) return reply({ success: false, error: 'x-organization-id required' }, 400);\n\n  const params = req.nextUrl.searchParams;
  const dealType = String(params.get('deal_type') || '').trim().toUpperCase();
  const status = String(params.get('status') || '').trim().toUpperCase();
  const dealIdRaw = params.get('deal_id');
  const limit = params.has('limit') ? Number(params.get('limit')) : 100;
  const offset = params.has('offset') ? Number(params.get('offset')) : 0;

  if (dealType && !['SALE', 'RENTAL'].includes(dealType)) {
    return reply({ success: false, error: 'deal_type must be SALE or RENTAL' }, 400);
  }
  if (status && !['OPEN', 'COMPLETED', 'LOST', 'CANCELLED', 'ON_HOLD'].includes(status)) {
    return reply({ success: false, error: 'Invalid deal status' }, 400);
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    return reply({ success: false, error: 'limit must be an integer between 1 and 200' }, 400);
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return reply({ success: false, error: 'offset must be a non-negative integer' }, 400);
  }
  if (dealIdRaw !== null && (!/^\d+$/.test(dealIdRaw) || Number(dealIdRaw) < 1)) {
    return reply({ success: false, error: 'deal_id must be a positive integer' }, 400);
  }

  // Existing BhairavMati seed/workflow records belong to organization 1.
  const organizationId = 1;

  try {
    const filters = [
      ...(dealType ? ['AND d.deal_type = ?'] : []),
      ...(status ? ['AND d.deal_status = ?'] : []),
      ...(dealIdRaw !== null ? ['AND d.id = ?'] : [])
    ].join(' ');
    const values = [
      organizationId,
      ...(dealType ? [dealType] : []),
      ...(status ? [status] : []),
      ...(dealIdRaw !== null ? [Number(dealIdRaw)] : [])
    ];

    const [deals] = await pool.execute<RowDataPacket[]>(
      `SELECT
         d.id AS deal_id,
         d.organization_id,
         d.deal_code,
         d.deal_type,
         d.deal_status,
         d.property_id,
         d.primary_agent_id,
         d.assigned_employee_id,
         d.current_stage_id,
         d.opened_at,
         p.property_title AS property_name,
         s.stage_code AS current_stage_code,
         s.stage_name AS current_stage_name
       FROM re_deals d
       LEFT JOIN re_properties p
         ON p.id = d.property_id
        AND p.organization_id = d.organization_id
        AND p.deleted_at IS NULL
       LEFT JOIN re_deal_stages s
         ON s.id = d.current_stage_id
        AND s.deal_type = d.deal_type
       WHERE d.organization_id = ?
         AND d.deleted_at IS NULL
         ${filters}
       ORDER BY d.id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      values
    );

    const [adminRows] = await pool.execute<RowDataPacket[]>(
      `SELECT id, organization_id, agent_code, full_name, agency_name,
              agent_type, specialization, agent_status, verification_status
       FROM re_agents
       WHERE organization_id = ?
         AND deleted_at IS NULL
         AND full_name LIKE ?
       ORDER BY id ASC
       LIMIT 1`,
      [organizationId, '%Ravindra%']
    );
    const admin = adminRows[0]
      ? { ...adminRows[0], display_role: 'Admin' }
      : null;

    // These fields are also used by the existing /api/v1/ai-agents endpoint.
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
    const employeeIds = [...new Set(
      deals.map((row) => Number(row.assigned_employee_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    )];
    const employeesById = new Map<number, RowDataPacket>();

    if (employeeIds.length) {
      const marks = employeeIds.map(() => '?').join(',');
      const [employees] = await pool.execute<RowDataPacket[]>(
        `SELECT id, employee_code, full_name, designation, employment_status
         FROM re_employees
         WHERE organization_id = ?
           AND deleted_at IS NULL
           AND id IN (${marks})`,
        [organizationId, ...employeeIds]
      );
      for (const employee of employees) {
        employeesById.set(Number(employee.id), employee);
      }
    }

    const humanAgentIds = [...new Set(
      deals.map((row) => Number(row.primary_agent_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    )];
    const humanAgentsById = new Map<number, RowDataPacket>();

    if (humanAgentIds.length) {
      const marks = humanAgentIds.map(() => '?').join(',');
      const [humanAgents] = await pool.execute<RowDataPacket[]>(
        `SELECT id, organization_id, agent_code, full_name, agency_name,
                agent_type, specialization, agent_status, verification_status
         FROM re_agents
         WHERE organization_id = ?
           AND deleted_at IS NULL
           AND id IN (${marks})`,
        [organizationId, ...humanAgentIds]
      );
      for (const agent of humanAgents) {
        humanAgentsById.set(Number(agent.id), agent);
      }
    }

    const historyByDeal = new Map<number, RowDataPacket[]>();
    const dealAgentLinksByDeal = new Map<number, RowDataPacket[]>();

    if (dealIds.length) {
      const marks = dealIds.map(() => '?').join(',');

      // Only the six columns that actually exist in the workflow migration.
      const [history] = await pool.execute<RowDataPacket[]>(
        `SELECT h.id, h.deal_id, h.from_stage_id, h.to_stage_id,
                h.changed_by, h.change_reason, h.changed_at,
                s.stage_code, s.stage_name
         FROM re_deal_stage_history h
         INNER JOIN re_deals d ON d.id = h.deal_id
         LEFT JOIN re_deal_stages s
           ON s.id = h.to_stage_id
          AND s.deal_type = d.deal_type
         WHERE h.deal_id IN (${marks})
         ORDER BY h.deal_id ASC, h.changed_at ASC, h.id ASC`,
        dealIds
      );

      for (const row of history) {
        const id = Number(row.deal_id);
        const rows = historyByDeal.get(id) || [];
        rows.push(row);
        historyByDeal.set(id, rows);
      }

      // re_deal_agents links human agents; AI assignment is stored on re_ai_agents.
      const [links] = await pool.execute<RowDataPacket[]>(
        `SELECT da.id, da.deal_id, da.agent_id, da.role, da.assigned_at,
                a.agent_code, a.full_name, a.agency_name, a.agent_type
         FROM re_deal_agents da
         LEFT JOIN re_agents a
           ON a.id = da.agent_id
          AND a.organization_id = ?
         WHERE da.deal_id IN (${marks})
         ORDER BY da.deal_id ASC, da.id ASC`,
        [organizationId, ...dealIds]
      );

      for (const row of links) {
        const id = Number(row.deal_id);
        const rows = dealAgentLinksByDeal.get(id) || [];
        rows.push(row);
        dealAgentLinksByDeal.set(id, rows);
      }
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

      const current = currentIndex >= 0 ? history[currentIndex] : null;
      const currentStarted = current?.changed_at ?? deal.opened_at ?? null;
      const pastRows = currentIndex >= 0
        ? history.slice(0, currentIndex)
        : history;

      const pastStages = pastRows.map((entry, index) => {
        const next = history[history.indexOf(entry) + 1] || null;
        return {
          history_id: Number(entry.id),
          stage_id: Number(entry.to_stage_id),
          stage_code: entry.stage_code ?? null,
          stage_name: entry.stage_name ?? null,
          status: 'COMPLETED',
          started_at: iso(entry.changed_at),
          completed_at: iso(next?.changed_at),
          calendar_days_spent: daysBetween(entry.changed_at, next?.changed_at),
          changed_by: entry.changed_by ?? null,
          change_reason: entry.change_reason ?? null
        };
      });

      const employeeId = deal.assigned_employee_id == null
        ? null : Number(deal.assigned_employee_id);
      const primaryAgentId = deal.primary_agent_id == null
        ? null : Number(deal.primary_agent_id);
      const employee = employeeId === null
        ? null : employeesById.get(employeeId) || null;
      const primaryAgent = primaryAgentId === null
        ? null : humanAgentsById.get(primaryAgentId) || null;
      const linkedAgents = dealAgentLinksByDeal.get(id) || [];
      const assignedAiAgents = aiAgents.filter((agent) =>
        Number(agent.assigned_deal_id) === id
      );

      return {
        deal_id: id,
        deal_code: deal.deal_code ?? null,
        deal_type: deal.deal_type ?? null,
        deal_status: deal.deal_status ?? null,
        deal_instance_name: deal.deal_code ?? ('Deal ' + id),
        deal_instance_code: deal.deal_code ?? null,
        organization_id: Number(deal.organization_id),
        primary_agent_id: primaryAgentId,
        primary_agent: primaryAgent,
        deal_agent_assignments: linkedAgents,
        assigned_employee_id: employeeId,
        assigned_employee: employee,
        property_id: deal.property_id == null ? null : Number(deal.property_id),
        property_name: deal.property_name ?? null,
        past_stages: pastStages,
        current_in_progress_stage: {
          stage_id: deal.current_stage_id == null ? null : Number(deal.current_stage_id),
          stage_code: deal.current_stage_code ?? null,
          stage_name: deal.current_stage_name ?? null,
          status: current ? 'IN_PROGRESS' : 'CURRENT_STAGE',
          started_at: iso(currentStarted),
          calendar_days_spent: daysBetween(currentStarted, new Date()),
          responsible_agent_id: null,
          ai_agent: findStageAiAgent(deal.current_stage_name, adminWorkforce.length ? adminWorkforce : aiAgents),
          days_ongoing: daysBetween(currentStarted, new Date())
        },
        ai_agents_assigned_to_deal: assignedAiAgents,\n        ai_agents_under_admin: adminWorkforce,
        milestones_achieved_till_now: [],
        supporting_documents_from_completed_stages: []
      };
    });

    return reply({
      success: true,
      data,
      workforce: {
        admin,
        ai_agents: aiAgents,
        ai_agents_reporting_to_admin: adminWorkforce
      },
      pagination: { limit, offset, returned: data.length },
      meta: {
        endpoint: 'deal-instances',
        organization_id: organizationId,
        read_only: true,
        filters: {
          deal_type: dealType || null,
          status: status || null,
          deal_id: dealIdRaw === null ? null : Number(dealIdRaw)
        }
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
