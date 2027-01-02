import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, id, org, readBody, reply } from '@/lib/api';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
export const runtime = 'nodejs';

export async function GET(req:NextRequest) {
  const denied = guard(req);
  if (denied) return denied;

  const organizationId = org(req);
  if (!organizationId) return reply({ error: 'x-organization-id required' }, 400);

  const params = req.nextUrl.searchParams;
  const type = String(params.get('deal_type') || '').toUpperCase();
  if (type && !['SALE', 'RENTAL'].includes(type)) {
    return reply({ error: 'deal_type must be SALE or RENTAL' }, 400);
  }

  const rawLimit = Number(params.get('limit') || 100);
  const rawOffset = Number(params.get('offset') || 0);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
    return reply({ error: 'limit must be an integer between 1 and 200' }, 400);
  }
  if (!Number.isInteger(rawOffset) || rawOffset < 0) {
    return reply({ error: 'offset must be a non-negative integer' }, 400);
  }

  try {
    const where = `d.organization_id = ? AND d.deleted_at IS NULL ${type ? 'AND d.deal_type = ?' : ''}`;
    const values = type ? [organizationId, type] : [organizationId];

    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT
         d.id, d.deal_code, d.customer_id, d.property_id, d.site_area_id,
         d.deal_type, d.current_stage_id, d.deal_status,
         d.assigned_employee_id, d.primary_agent_id, d.agreed_amount,
         d.opened_at, d.created_at, d.updated_at,
         s.stage_code, s.stage_name, s.stage_order,
         c.full_name AS customer_name,
         p.property_code, p.property_title,
         sa.area_name AS site_area_name,
         e.full_name AS employee_name,
         a.full_name AS agent_name
       FROM re_deals d
       LEFT JOIN re_deal_stages s
         ON s.id = d.current_stage_id AND s.deal_type = d.deal_type
       LEFT JOIN re_customers c
         ON c.id = d.customer_id AND c.organization_id = d.organization_id
       LEFT JOIN re_properties p
         ON p.id = d.property_id AND p.organization_id = d.organization_id
       LEFT JOIN re_site_areas sa
         ON sa.id = d.site_area_id AND sa.organization_id = d.organization_id
       LEFT JOIN re_employees e
         ON e.id = d.assigned_employee_id AND e.organization_id = d.organization_id
       LEFT JOIN re_agents a
         ON a.id = d.primary_agent_id AND a.organization_id = d.organization_id
       WHERE ${where}
       ORDER BY d.id DESC
       LIMIT ? OFFSET ?`,
      [...values, rawLimit, rawOffset]
    );

    const [countRows] = await pool.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM re_deals d WHERE ${where}`,
      values
    );

    return reply({
      data: rows,
      pagination: {
        limit: rawLimit,
        offset: rawOffset,
        total: Number(countRows[0]?.total || 0),
        returned: rows.length,
        has_more: rawOffset + rows.length < Number(countRows[0]?.total || 0),
      },
      filters: { deal_type: type || null },
    });
  } catch (error) {
    console.error('Deal list query failed:', error instanceof Error ? error.message : 'unknown');
    return fail(error);
  }
}

export async function POST(req:NextRequest) {
  const denied=guard(req);if(denied)return denied;const organizationId=org(req);if(!organizationId)return reply({error:'x-organization-id required'},400);
  const body=await readBody(req);if(!body)return reply({error:'JSON object required'},400);
  const customerId=id(body.customer_id),propertyId=id(body.property_id),employeeId=id(body.assigned_employee_id),agentId=id(body.primary_agent_id),stageId=id(body.current_stage_id);
  const dealType=String(body.deal_type||'').toUpperCase();
  if(!customerId||!propertyId||!employeeId||!agentId||!stageId||!['SALE','RENTAL'].includes(dealType))return reply({error:'Customer, property, employee, agent, initial stage and deal type are required'},400);
  const amount=body.agreed_amount===null||body.agreed_amount===undefined||body.agreed_amount===''?null:Number(body.agreed_amount);
  if(amount!==null&&(!Number.isFinite(amount)||amount<0))return reply({error:'agreed_amount must be a non-negative number'},400);
  const conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [customer]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_customers WHERE id=? AND organization_id=? AND customer_status=\'ACTIVE\' AND deleted_at IS NULL FOR UPDATE',[customerId,organizationId]);
    const [property]=await conn.execute<RowDataPacket[]>('SELECT id,site_area_id,listing_type,approval_status,listing_status FROM re_properties WHERE id=? AND organization_id=? AND deleted_at IS NULL FOR UPDATE',[propertyId,organizationId]);
    const [stages]=await conn.execute<RowDataPacket[]>('SELECT id,stage_order FROM re_deal_stages WHERE id=? AND deal_type=? AND is_active=1',[stageId,dealType]);
    const [first]=await conn.execute<RowDataPacket[]>('SELECT MIN(stage_order) AS first_order FROM re_deal_stages WHERE deal_type=? AND is_active=1',[dealType]);
    const [employee]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_employees WHERE id=? AND organization_id=? AND employment_status=\'ACTIVE\' AND deleted_at IS NULL',[employeeId,organizationId]);
    const [agent]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_agents WHERE id=? AND organization_id=? AND agent_status=\'ACTIVE\' AND verification_status=\'VERIFIED\' AND deleted_at IS NULL',[agentId,organizationId]);
    if(!customer[0]||!property[0]||String(property[0].listing_type).toUpperCase()!==dealType||String(property[0].approval_status).toUpperCase()!=='APPROVED'||!stages[0]||Number(stages[0].stage_order)!==Number(first[0]?.first_order)||!employee[0]||!agent[0]) {
      await conn.rollback();return reply({error:'Validation failed. Check customer, approved property of matching deal type, initial stage, active employee and active verified agent.'},409);
    }
    const [result]=await conn.execute<ResultSetHeader>('INSERT INTO re_deals (organization_id,deal_code,customer_id,property_id,site_area_id,deal_type,current_stage_id,deal_status,assigned_employee_id,primary_agent_id,agreed_amount,opened_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,?)',[organizationId,body.deal_code??null,customerId,propertyId,property[0].site_area_id,dealType,stageId,'OPEN',employeeId,agentId,amount,id(body.created_by)] as any[]);
    await conn.execute('INSERT INTO re_deal_agents (deal_id,agent_id,role,assigned_at) VALUES (?,?,?,CURRENT_TIMESTAMP)',[result.insertId,agentId,'PRIMARY']);
    await conn.execute('INSERT INTO re_deal_stage_history (deal_id,from_stage_id,to_stage_id,changed_by,change_reason,changed_at) VALUES (?,NULL,?,?,?,CURRENT_TIMESTAMP)',[result.insertId,stageId,id(body.created_by),'Deal created']);
    await conn.execute('INSERT INTO re_deal_activities (deal_id,activity_type,subject,performed_by,activity_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',[result.insertId,'DEAL_CREATED','Deal created',id(body.created_by)]);
    await conn.commit();return reply({id:result.insertId,message:'Deal created'},201);
  } catch(error){await conn.rollback();return fail(error);} finally{conn.release();}
}
