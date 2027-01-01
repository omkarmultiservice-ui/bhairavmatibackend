import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, id, org, readBody, reply } from '@/lib/api';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';

export const runtime = 'nodejs';
const SOURCES = new Set(['WEBSITE','PROPERTY_PORTAL','WHATSAPP','PHONE_CALL','WALK_IN','REFERRAL','FACEBOOK','INSTAGRAM','CSV_IMPORT','API','AI_VOICE','OTHER']);
const REQUIREMENTS = new Set(['SALE','RENTAL','GENERAL']);

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}
function normaliseMobile(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/[^0-9]/g, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}
function normaliseEmail(value: string | null): string | null {
  return value ? value.trim().toLowerCase() : null;
}

export async function GET(req: NextRequest) {
  const denied = guard(req); if (denied) return denied;
  const organizationId = org(req); if (!organizationId) return reply({ error: 'x-organization-id required' }, 400);
  const status = cleanText(req.nextUrl.searchParams.get('status'), 24);
  const requirement = cleanText(req.nextUrl.searchParams.get('requirement_type'), 16)?.toUpperCase();
  if (requirement && !REQUIREMENTS.has(requirement)) return reply({ error: 'requirement_type must be SALE, RENTAL or GENERAL' }, 400);
  try {
    const where = ['organization_id=?','deleted_at IS NULL'];
    const params: (string|number)[] = [organizationId];
    if (status) { where.push('lead_status=?'); params.push(status.toUpperCase()); }
    if (requirement) { where.push('requirement_type=?'); params.push(requirement); }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT id,lead_code,lead_name,mobile,email,requirement_type,preferred_location,budget_min,budget_max,assigned_employee_id,lead_status,first_received_at,last_received_at FROM re_leads WHERE ${where.join(' AND ')} ORDER BY last_received_at DESC LIMIT 200`,
      params
    );
    return reply({ data: rows });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  const denied = guard(req); if (denied) return denied;
  const organizationId = org(req); if (!organizationId) return reply({ error: 'x-organization-id required' }, 400);
  const body = await readBody(req); if (!body) return reply({ error: 'JSON object required' }, 400);

  const allowed = new Set(['lead_name','mobile','email','source_code','source_name','external_reference','campaign_code','source_metadata','requirement_type','requirement_details','preferred_location','budget_min','budget_max','assigned_employee_id','created_by']);
  const invalid = Object.keys(body).filter(k => !allowed.has(k));
  if (invalid.length) return reply({ error: 'Unsupported lead fields', fields: invalid }, 400);

  const leadName = cleanText(body.lead_name, 200);
  const mobile = cleanText(body.mobile, 32);
  const email = cleanText(body.email, 255);
  const mobileNormalized = normaliseMobile(mobile);
  const emailNormalized = normaliseEmail(email);
  if (!leadName && !mobileNormalized) return reply({ error: 'Provide at least a lead_name or a valid mobile number' }, 400);
  if (mobile && !mobileNormalized) return reply({ error: 'mobile must contain 7 to 15 digits' }, 400);
  if (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) return reply({ error: 'email is invalid' }, 400);

  const sourceCode = String(body.source_code || 'OTHER').trim().toUpperCase();
  if (!SOURCES.has(sourceCode)) return reply({ error: 'Unsupported source_code' }, 400);
  const requirementType = String(body.requirement_type || 'GENERAL').trim().toUpperCase();
  if (!REQUIREMENTS.has(requirementType)) return reply({ error: 'requirement_type must be SALE, RENTAL or GENERAL' }, 400);
  const budgetMin = body.budget_min === undefined || body.budget_min === null || body.budget_min === '' ? null : Number(body.budget_min);
  const budgetMax = body.budget_max === undefined || body.budget_max === null || body.budget_max === '' ? null : Number(body.budget_max);
  if ((budgetMin !== null && (!Number.isFinite(budgetMin) || budgetMin < 0)) || (budgetMax !== null && (!Number.isFinite(budgetMax) || budgetMax < 0)) || (budgetMin !== null && budgetMax !== null && budgetMin > budgetMax)) return reply({ error: 'Budget range is invalid' }, 400);
  const assignedEmployeeId = body.assigned_employee_id == null ? null : id(body.assigned_employee_id);
  if (body.assigned_employee_id != null && !assignedEmployeeId) return reply({ error: 'assigned_employee_id must be a positive integer' }, 400);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (assignedEmployeeId) {
      const [employees] = await conn.execute<RowDataPacket[]>('SELECT id FROM re_employees WHERE id=? AND organization_id=? AND employment_status=\'ACTIVE\' AND deleted_at IS NULL FOR UPDATE', [assignedEmployeeId, organizationId]);
      if (!employees[0]) { await conn.rollback(); return reply({ error: 'Assigned employee is not active in this organisation' }, 400); }
    }

    const externalReference = cleanText(body.external_reference, 191);
    if (externalReference) {
      const [existingSource] = await conn.execute<RowDataPacket[]>('SELECT id,lead_id FROM re_lead_sources WHERE organization_id=? AND source_code=? AND external_reference=? FOR UPDATE', [organizationId, sourceCode, externalReference]);
      if (existingSource[0]) {
        await conn.commit();
        return reply({ id: Number(existingSource[0].lead_id), duplicate_intake: true, message: 'This source reference has already been received' }, 200);
      }
    }

    const matches = new Map<number, RowDataPacket>();
    if (mobileNormalized || emailNormalized) {
      const clauses: string[] = [];
      const values: (string|number)[] = [organizationId];
      if (mobileNormalized) { clauses.push('mobile_normalized=?'); values.push(mobileNormalized); }
      if (emailNormalized) { clauses.push('email_normalized=?'); values.push(emailNormalized); }
      const [found] = await conn.execute<RowDataPacket[]>(`SELECT id,lead_name,mobile,email FROM re_leads WHERE organization_id=? AND deleted_at IS NULL AND (${clauses.join(' OR ')}) FOR UPDATE`, values);
      for (const row of found) matches.set(Number(row.id), row);
    }
    if (matches.size > 1) {
      await conn.rollback();
      return reply({ error: 'Possible duplicate conflict: mobile and email match different existing leads. Manual review required.', candidate_lead_ids: [...matches.keys()] }, 409);
    }

    let leadId: number;
    let created = false;
    const match = [...matches.values()][0];
    if (match) {
      leadId = Number(match.id);
      await conn.execute(
        'UPDATE re_leads SET lead_name=COALESCE(lead_name,?), mobile=COALESCE(mobile,?), mobile_normalized=COALESCE(mobile_normalized,?), email=COALESCE(email,?), email_normalized=COALESCE(email_normalized,?), requirement_type=CASE WHEN requirement_type=\'GENERAL\' THEN ? ELSE requirement_type END, preferred_location=COALESCE(preferred_location,?), budget_min=COALESCE(budget_min,?), budget_max=COALESCE(budget_max,?), last_received_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=? AND organization_id=?',
        [leadName,mobile,mobileNormalized,email,emailNormalized,requirementType,cleanText(body.preferred_location,255),budgetMin,budgetMax,leadId,organizationId]
      );
    } else {
      const [insert] = await conn.execute<ResultSetHeader>(
        'INSERT INTO re_leads (organization_id,lead_name,mobile,mobile_normalized,email,email_normalized,requirement_type,requirement_details,preferred_location,budget_min,budget_max,assigned_employee_id,lead_status,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,\'NEW\',?)',
        [organizationId,leadName,mobile,mobileNormalized,email,emailNormalized,requirementType,body.requirement_details == null ? null : JSON.stringify(body.requirement_details),cleanText(body.preferred_location,255),budgetMin,budgetMax,assignedEmployeeId,id(body.created_by)] as any[]
      );
      leadId = Number(insert.insertId);
      created = true;
      await conn.execute('UPDATE re_leads SET lead_code=? WHERE id=? AND organization_id=?', [`LD-${leadId}`,leadId,organizationId]);
    }

    await conn.execute(
      'INSERT INTO re_lead_sources (organization_id,lead_id,source_code,source_name,external_reference,campaign_code,source_metadata) VALUES (?,?,?,?,?,?,?)',
      [organizationId,leadId,sourceCode,cleanText(body.source_name,120),externalReference,cleanText(body.campaign_code,120),body.source_metadata == null ? null : JSON.stringify(body.source_metadata)] as any[]
    );
    await conn.commit();
    return reply({ id: leadId, lead_code: `LD-${leadId}`, created, duplicate_matched: Boolean(match), message: created ? 'Lead received' : 'Lead matched and intake source recorded' }, created ? 201 : 200);
  } catch (error) {
    await conn.rollback();
    return fail(error);
  } finally { conn.release(); }
}
