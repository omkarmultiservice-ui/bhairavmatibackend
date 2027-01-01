import { NextRequest } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { pool } from '@/lib/db';
import { fail, readBody, reply } from '@/lib/api';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';

function validSecret(received: string | null, expected: string) {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const expectedToken = process.env.PROPERTY_APPROVER_AGENT_TOKEN;
  const configuredAgentId = Number(process.env.PROPERTY_APPROVER_AGENT_ID || 0);
  if (!expectedToken || !Number.isSafeInteger(configuredAgentId) || configuredAgentId < 1) {
    return reply({ error: 'Property approver authentication is not configured' }, 503);
  }
  if (!validSecret(req.headers.get('x-property-approver-token'), expectedToken)) {
    return reply({ error: 'Only the configured property approver may approve properties' }, 403);
  }

  const { id: rawId } = await context.params;
  const propertyId = Number(rawId);
  if (!Number.isSafeInteger(propertyId) || propertyId < 1) return reply({ error: 'Invalid property id' }, 400);

  const body = await readBody(req);
  const decision = String(body?.decision || '').toUpperCase();
  if (!body || !['APPROVED', 'REJECTED'].includes(decision)) {
    return reply({ error: 'decision must be APPROVED or REJECTED' }, 400);
  }
  const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 2000) : null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [approvers] = await conn.execute<RowDataPacket[]>(
      `SELECT a.id, a.organization_id
       FROM re_agents a
       INNER JOIN re_property_approval_config c
         ON c.organization_id = a.organization_id
        AND c.approver_agent_id = a.id
        AND c.is_active = 1
       WHERE a.id = ? AND a.agent_status = 'ACTIVE'
       LIMIT 1 FOR UPDATE`,
      [configuredAgentId]
    );
    if (!approvers[0]) {
      await conn.rollback();
      return reply({ error: 'This agent is not an active configured property approver' }, 403);
    }
    const organizationId = Number(approvers[0].organization_id);

    const [properties] = await conn.execute<RowDataPacket[]>(
      'SELECT id, approval_status FROM re_properties WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE',
      [propertyId, organizationId]
    );
    if (!properties[0]) {
      await conn.rollback();
      return reply({ error: 'Property not found in the approver organization' }, 404);
    }
    if (String(properties[0].approval_status || '').toUpperCase() !== 'PENDING') {
      await conn.rollback();
      return reply({ error: 'Only pending properties can be approved or rejected', current_status: properties[0].approval_status }, 409);
    }

    await conn.execute<ResultSetHeader>(
      'UPDATE re_properties SET approval_status = ? WHERE id = ? AND organization_id = ?',
      [decision, propertyId, organizationId]
    );
    await conn.execute<ResultSetHeader>(
      `INSERT INTO re_property_approval_history
        (organization_id, property_id, approver_agent_id, decision, remarks)
       VALUES (?, ?, ?, ?, ?)`,
      [organizationId, propertyId, configuredAgentId, decision, remarks]
    );

    await conn.commit();
    return reply({ message: `Property ${decision.toLowerCase()}`, property_id: propertyId, organization_id: organizationId, approver_agent_id: configuredAgentId, approval_status: decision });
  } catch (error) {
    await conn.rollback();
    return fail(error);
  } finally {
    conn.release();
  }
}
