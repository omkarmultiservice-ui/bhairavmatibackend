import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { guard, org, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const required: Record<string, string[]> = {
  re_properties: ['id', 'organization_id', 'deleted_at', 'listing_type', 'approval_status'],
  re_deals: ['id', 'organization_id', 'deleted_at', 'deal_type', 'current_stage_id', 'customer_id', 'property_id', 'assigned_employee_id', 'primary_agent_id'],
  re_deal_stages: ['id', 'deal_type', 'stage_code', 'stage_name', 'stage_order', 'is_active', 'is_terminal'],
  re_deal_stage_history: ['id', 'deal_id', 'from_stage_id', 'to_stage_id', 'changed_by', 'change_reason', 'changed_at'],
  re_deal_agents: ['id', 'deal_id', 'agent_id', 'role', 'assigned_at'],
  re_deal_activities: ['id', 'deal_id', 'activity_type', 'subject', 'performed_by', 'activity_at'],
  re_customers: ['id', 'organization_id'],
  re_property_approval_config: ['id', 'organization_id', 'approver_agent_id', 'is_active'],
  re_property_approval_history: ['id', 'organization_id', 'property_id', 'approver_agent_id', 'decision', 'created_at'],
  re_employees: ['id', 'organization_id', 'employment_status', 'deleted_at'],
  re_agents: ['id', 'organization_id', 'agent_status', 'verification_status', 'deleted_at'],
  re_deal_resource_active_locks: ['id', 'organization_id', 'lock_status', 'resource_type', 'resource_id'],
  re_deal_resource_lock_history: ['id', 'resource_type', 'resource_id', 'deal_id', 'action', 'action_at'],
  re_agent_area_mapping: ['id', 'organization_id', 'agent_id', 'site_area_id', 'is_active'],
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

    const configuredAgentId = Number(process.env.PROPERTY_APPROVER_AGENT_ID || 0);
    const approvalTokenConfigured = Boolean(process.env.PROPERTY_APPROVER_AGENT_TOKEN);
    let approver: Record<string, unknown> | null = null;
    const configTable = actual.get('re_property_approval_config');
    const agentTable = actual.get('re_agents');
    if (configTable && agentTable) {
      const [approverRows] = await pool.execute<RowDataPacket[]>(
        `SELECT c.organization_id, c.approver_agent_id, c.is_active AS config_active,
                a.agent_status, a.verification_status
         FROM re_property_approval_config c
         LEFT JOIN re_agents a ON a.id = c.approver_agent_id
         WHERE c.approver_agent_id = ?
         LIMIT 5`,
        [configuredAgentId]
      );
      approver = approverRows.length ? {
        configured_agent_id: configuredAgentId,
        token_configured: approvalTokenConfigured,
        matches: approverRows.map(row => ({
          organization_id: Number(row.organization_id),
          approver_agent_id: Number(row.approver_agent_id),
          config_active: Number(row.config_active) === 1,
          agent_status: row.agent_status ?? null,
          verification_status: row.verification_status ?? null,
          eligible: Number(row.config_active) === 1 && String(row.agent_status).toUpperCase() === 'ACTIVE',
        })),
      } : { configured_agent_id: configuredAgentId || null, token_configured: approvalTokenConfigured, matches: [] };
    } else {
      approver = { configured_agent_id: configuredAgentId || null, token_configured: approvalTokenConfigured, config_table_exists: Boolean(configTable), agent_table_exists: Boolean(agentTable) };
    }

    const [propertyRows] = await pool.execute<RowDataPacket[]>(
      'SELECT id, organization_id, property_title, approval_status FROM re_properties WHERE organization_id = ? AND deleted_at IS NULL ORDER BY id',
      [organizationId]
    );

    return reply({
      status: 'diagnostic_complete',
      database: 'connected',
      organization_id: organizationId,
      tables,
      property_records: propertyRows.map(row => ({ id: Number(row.id), organization_id: Number(row.organization_id), property_title: row.property_title, approval_status: row.approval_status })),
      approver_diagnostic: approver,
    });
  } catch (error) {
    console.error('BhairavMati schema diagnostic failed:', error instanceof Error ? error.message : 'unknown');
    return reply({ error: 'Schema diagnostic failed' }, 500);
  }
}
