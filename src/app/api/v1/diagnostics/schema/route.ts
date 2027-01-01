import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { guard, org, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const required: Record<string, string[]> = {
  re_properties: ['id', 'organization_id', 'deleted_at', 'listing_type', 'approval_status'],
  re_deals: ['id', 'organization_id', 'deleted_at', 'deal_type', 'current_stage_id'],
  re_deal_stages: ['id', 'deal_type', 'is_active'],
  re_deal_stage_history: ['id', 'deal_id', 'from_stage_id', 'to_stage_id', 'changed_at'],
  re_employees: ['id', 'organization_id', 'employment_status', 'deleted_at'],
  re_agents: ['id', 'organization_id', 'agent_status', 'verification_status', 'deleted_at'],
  re_deal_resource_active_locks: ['id', 'organization_id', 'lock_status', 'resource_type', 'resource_id'],
};

export async function GET(req: NextRequest) {
  const denied = guard(req);
  if (denied) return denied;
  const organizationId = org(req);
  if (!organizationId) return reply({ error: 'x-organization-id required' }, 400);

  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()'
    );
    const actual = new Map<string, Set<string>>();
    for (const row of rows) {
      const table = String(row.TABLE_NAME);
      if (!actual.has(table)) actual.set(table, new Set());
      actual.get(table)!.add(String(row.COLUMN_NAME));
    }

    const tables = Object.entries(required).map(([table, columns]) => {
      const found = actual.get(table);
      return {
        table,
        exists: Boolean(found),
        missing_columns: columns.filter(column => !found?.has(column)),
      };
    });

    return reply({
      status: 'diagnostic_complete',
      database: 'connected',
      organization_id: organizationId,
      tables,
    });
  } catch (error) {
    console.error('BhairavMati schema diagnostic failed:', error instanceof Error ? error.message : 'unknown');
    return reply({ error: 'Schema diagnostic failed' }, 500);
  }
}
