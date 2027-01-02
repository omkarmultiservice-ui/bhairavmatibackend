import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { fail, guard, org, reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Read-only, organisation-scoped JSON feed. No writes or schema changes. */
export async function GET(req: NextRequest) {
  const denied = guard(req);
  if (denied) return denied;
  const organizationId = org(req);
  if (!organizationId) return reply({ error: 'x-organization-id header required' }, 400);

  const rawLimit = Number(req.nextUrl.searchParams.get('limit') || 200);
  const rawOffset = Number(req.nextUrl.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 ||
      !Number.isSafeInteger(rawOffset) || rawOffset < 0) {
    return reply({ error: 'limit must be a positive integer and offset a non-negative integer' }, 400);
  }
  const limit = Math.min(rawLimit, 500);
  const offset = rawOffset;

  try {
    // Resolve the already-existing deal-instance/prerequisite table from the
    // live schema instead of assuming a table name or creating one.
    const [schemaRows] = await pool.execute<RowDataPacket[]>(
      "SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME LIKE 're\\_%' ESCAPE '\\\\' AND (TABLE_NAME LIKE '%deal%instance%' OR TABLE_NAME LIKE '%deal%prerequisite%')"
    );
    const schema = new Map<string, Set<string>>();
    for (const row of schemaRows) {
      const table = String(row.TABLE_NAME);
      if (!schema.has(table)) schema.set(table, new Set());
      schema.get(table)!.add(String(row.COLUMN_NAME));
    }
    const instanceTable = [...schema.entries()].find(([name, columns]) =>
      (name.includes('instance') || name.includes('prerequisite')) &&
      columns.has('organization_id') && columns.has('deal_id')
    );
    let dealInstances: RowDataPacket[] = [];
    let instanceSource: string | null = null;
    if (instanceTable) {
      const table = instanceTable[0].replace(/\`/g, '\`\`');
      const [rows] = await pool.execute<RowDataPacket[]>(
        `SELECT i.* FROM \`${table}\` i INNER JOIN re_deals d ON d.id=i.deal_id AND d.organization_id=i.organization_id WHERE i.organization_id=? AND d.deleted_at IS NULL ORDER BY i.deal_id, i.id LIMIT ? OFFSET ?`,
        [organizationId, limit, offset]
      );
      dealInstances = rows;
      instanceSource = instanceTable[0];
    }

    const [
      [siteAreas],
      [agents],
      [properties],
      [stages],
      [deals],
      [stageHistory],
    ] = await Promise.all([
      pool.execute<RowDataPacket[]>('SELECT * FROM re_site_areas WHERE organization_id=? AND deleted_at IS NULL ORDER BY area_name LIMIT ? OFFSET ?', [organizationId, limit, offset]),
      pool.execute<RowDataPacket[]>('SELECT * FROM re_agents WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?', [organizationId, limit, offset]),
      pool.execute<RowDataPacket[]>('SELECT * FROM re_properties WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?', [organizationId, limit, offset]),
      pool.execute<RowDataPacket[]>('SELECT * FROM re_deal_stages WHERE is_active=1 ORDER BY deal_type, stage_order, id'),
      pool.execute<RowDataPacket[]>('SELECT * FROM re_deals WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?', [organizationId, limit, offset]),
      pool.execute<RowDataPacket[]>('SELECT h.* FROM re_deal_stage_history h INNER JOIN re_deals d ON d.id=h.deal_id WHERE d.organization_id=? AND d.deleted_at IS NULL ORDER BY h.changed_at DESC, h.id DESC LIMIT ? OFFSET ?', [organizationId, limit, offset]),
    ]);

    return reply({
      success: true,
      organization_id: organizationId,
      generated_at: new Date().toISOString(),
      pagination: { limit, offset },
      data: {
        site_areas: siteAreas,
        agents,
        properties,
        stages,
        deals,
        deal_instances: dealInstances,
        deal_stage_history: stageHistory,
      },
      meta: {
        deal_instances_source_table: instanceSource,
        deal_instances_available: Boolean(instanceSource),
      },
      counts: {
        site_areas: siteAreas.length,
        agents: agents.length,
        properties: properties.length,
        stages: stages.length,
        deals: deals.length,
        deal_instances: dealInstances.length,
        deal_stage_history: stageHistory.length,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
