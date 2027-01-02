import { NextRequest } from 'next/server';
import type { RowDataPacket } from 'mysql2';
import { pool } from '@/lib/db';
import { fail, guard, org, reply } from '@/lib/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Read-only organisation-scoped data feed for trusted backend consumers.
 * Existing records are never modified by this endpoint.
 */
export async function GET(req: NextRequest) {
  const denied = guard(req);
  if (denied) return denied;

  const organizationId = org(req);
  if (!organizationId) {
    return reply({ error: 'x-organization-id header required' }, 400);
  }

  const requestedLimit = Number(req.nextUrl.searchParams.get('limit') || 200);
  const requestedOffset = Number(req.nextUrl.searchParams.get('offset') || 0);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 ||
      !Number.isSafeInteger(requestedOffset) || requestedOffset < 0) {
    return reply({ error: 'limit must be a positive integer and offset a non-negative integer' }, 400);
  }
  const limit = Math.min(requestedLimit, 500);
  const offset = requestedOffset;

  try {
    const [
      [siteAreas],
      [agents],
      [properties],
      [stages],
      [deals],
      [dealInstances],
      [stageHistory],
    ] = await Promise.all([
      pool.execute<RowDataPacket[]>(
        'SELECT * FROM re_site_areas WHERE organization_id=? AND deleted_at IS NULL ORDER BY area_name LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT * FROM re_agents WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT * FROM re_properties WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT * FROM re_deal_stages WHERE is_active=1 ORDER BY deal_type, stage_order, id'
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT * FROM re_deals WHERE organization_id=? AND deleted_at IS NULL ORDER BY id DESC LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT rp.* FROM re_rental_deal_prerequisites rp INNER JOIN re_deals d ON d.id=rp.deal_id AND d.organization_id=rp.organization_id WHERE rp.organization_id=? AND d.deleted_at IS NULL ORDER BY rp.deal_id, rp.stage_code, rp.prerequisite_order, rp.id LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
      pool.execute<RowDataPacket[]>(
        'SELECT h.* FROM re_deal_stage_history h INNER JOIN re_deals d ON d.id=h.deal_id WHERE d.organization_id=? AND d.deleted_at IS NULL ORDER BY h.changed_at DESC, h.id DESC LIMIT ? OFFSET ?',
        [organizationId, limit, offset]
      ),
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
