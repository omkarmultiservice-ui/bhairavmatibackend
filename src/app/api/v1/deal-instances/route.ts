import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { fail, guard, org, reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const safeTable = (name: string) => name.replace(/`/g, '``');
const daysBetween = (from: unknown, to: unknown) => {
  if (!from || !to) return null;
  const a = new Date(String(from)).getTime();
  const b = new Date(String(to)).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((b - a) / 86400000));
};

/** Read-only deal-instance reporting endpoint. All records are organisation-scoped. */
export async function GET(req: NextRequest) {
  const denied = guard(req);
  if (denied) return denied;
  const organizationId = org(req);
  if (!organizationId) return reply({ error: 'x-organization-id required' }, 400);

  const params = req.nextUrl.searchParams;
  const dealId = params.get('deal_id');
  const rawLimit = Number(params.get('limit') || 100);
  const rawOffset = Number(params.get('offset') || 0);
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 200 ||
      !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
    return reply({ error: 'limit must be 1..200 and offset must be a non-negative integer' }, 400);
  }
  if (dealId !== null && (!/^\d+$/.test(dealId) || Number(dealId) < 1)) {
    return reply({ error: 'deal_id must be a positive integer' }, 400);
  }

  try {
    const [schemaRows] = await pool.execute<RowDataPacket[]>(
      "SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME LIKE 're\\_%'"
    );
    const schema = new Map<string, Set<string>>();
    for (const row of schemaRows) {
      const table = String(row.TABLE_NAME);
      if (!schema.has(table)) schema.set(table, new Set());
      schema.get(table)!.add(String(row.COLUMN_NAME));
    }

    const instanceEntry = [...schema.entries()].find(([name, cols]) =>
      name.toLowerCase().includes('deal') && name.toLowerCase().includes('instance') &&
      cols.has('organization_id') && cols.has('deal_id') &&
      (cols.has('deal_instance_code') || cols.has('instance_code'))
    );
    const milestoneEntry = [...schema.entries()].find(([name, cols]) =>
      name.toLowerCase().includes('milestone') &&
      cols.has('organization_id') && cols.has('deal_id')
    );

    const where = dealId ? ' AND d.id=?' : '';
    const queryValues = dealId ? [organizationId, Number(dealId), rawLimit, rawOffset] : [organizationId, rawLimit, rawOffset];
    const [deals] = await pool.execute<RowDataPacket[]>(
      `SELECT d.id AS deal_id, d.deal_code, d.organization_id, d.property_id,
              d.primary_agent_id AS agent_id, d.current_stage_id, d.deal_type,
              d.deal_status, d.opened_at, p.property_title AS property_name,
              cs.stage_name AS current_stage_name
       FROM re_deals d
       LEFT JOIN re_properties p ON p.id=d.property_id AND p.organization_id=d.organization_id
       LEFT JOIN re_deal_stages cs ON cs.id=d.current_stage_id AND cs.deal_type=d.deal_type
       WHERE d.organization_id=? AND d.deleted_at IS NULL${where}
       ORDER BY d.id DESC LIMIT ? OFFSET ?`,
      queryValues
    );

    const results = [];
    for (const deal of deals) {
      const did = Number(deal.deal_id);
      let instanceCode: unknown = null;
      if (instanceEntry) {
        const table = safeTable(instanceEntry[0]);
        const codeColumn = instanceEntry[1].has('deal_instance_code') ? 'deal_instance_code' : 'instance_code';
        const [instances] = await pool.execute<RowDataPacket[]>(
          `SELECT ${codeColumn} AS deal_instance_code FROM ${'`'}${table}${'`'} WHERE organization_id=? AND deal_id=? ORDER BY id DESC LIMIT 1`,
          [organizationId, did]
        );
        instanceCode = instances[0]?.deal_instance_code ?? null;
      }

      const [history] = await pool.execute<RowDataPacket[]>(
        `SELECT h.id, h.from_stage_id, h.to_stage_id, h.changed_at,
                fs.stage_name AS from_stage_name, ts.stage_name AS stage_name
         FROM re_deal_stage_history h
         INNER JOIN re_deals d ON d.id=h.deal_id AND d.organization_id=?
         LEFT JOIN re_deal_stages fs ON fs.id=h.from_stage_id
         LEFT JOIN re_deal_stages ts ON ts.id=h.to_stage_id
         WHERE h.deal_id=? ORDER BY h.changed_at ASC, h.id ASC`,
        [organizationId, did]
      );

      const pastStages = history.map((entry, index) => {
        const next = history[index + 1];
        const completionDate = next?.changed_at ?? null;
        return {
          stage_name: entry.stage_name,
          started_at: entry.changed_at,
          completion_date: completionDate,
          days_worked_on_stage: completionDate ? daysBetween(entry.changed_at, completionDate) : null,
          status: completionDate ? 'COMPLETED' : 'CURRENT',
        };
      }).filter((entry, index) => index < history.length - 1);

      const currentHistory = [...history].reverse().find(entry => Number(entry.to_stage_id) === Number(deal.current_stage_id));
      const currentStageDays = currentHistory ? daysBetween(currentHistory.changed_at, new Date().toISOString()) : null;

      let milestones: RowDataPacket[] = [];
      if (milestoneEntry) {
        const table = safeTable(milestoneEntry[0]);
        const [rows] = await pool.execute<RowDataPacket[]>(
          `SELECT * FROM ${'`'}${table}${'`'} WHERE organization_id=? AND deal_id=? ORDER BY id`,
          [organizationId, did]
        );
        milestones = rows;
      }

      results.push({
        deal_code: deal.deal_code,
        deal_instance_code: instanceCode,
        agent_id: deal.agent_id === null ? null : Number(deal.agent_id),
        property_id: Number(deal.property_id),
        property_name: deal.property_name,
        past_stages: pastStages,
        current_in_progress_stage: {
          stage_name: deal.current_stage_name,
          days_ongoing: currentStageDays,
          started_at: currentHistory?.changed_at ?? null,
        },
        supporting_documents_from_completed_stages: [],
        milestones_achieved_till_now: milestones,
        days_to_completion: null,
        chances_to_complete_success: null,
        chances_of_lost: null,
        data_availability: {
          deal_instance_code: Boolean(instanceEntry),
          stage_specific_supporting_documents: false,
          milestones: Boolean(milestoneEntry),
          completion_forecast: false,
          success_and_lost_probabilities: false,
        },
      });
    }

    return reply({
      success: true,
      organization_id: organizationId,
      generated_at: new Date().toISOString(),
      pagination: { limit: rawLimit, offset: rawOffset, returned: results.length },
      data: results,
      meta: {
        endpoint: 'deal-instances',
        read_only: true,
        note: 'Unavailable values are null or empty; this endpoint does not invent instance codes, stage-linked documents, forecasts, or probabilities.',
      },
    });
  } catch (error) {
    return fail(error);
  }
}
