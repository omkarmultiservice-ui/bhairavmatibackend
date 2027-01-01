import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, id, org, readBody, reply } from '@/lib/api';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
export const runtime='nodejs';
export async function POST(req:NextRequest) {
 const denied=guard(req);if(denied)return denied;const organizationId=org(req);if(!organizationId)return reply({error:'x-organization-id required'},400);
 const body=await readBody(req);
 if(!body)return reply({error:'JSON object required'},400);
 const agentId=id(body.agent_id),siteAreaId=id(body.site_area_id);
 if(!agentId||!siteAreaId)return reply({error:'agent_id and site_area_id are required'},400);
 const conn=await pool.getConnection();
 try {
  await conn.beginTransaction();
  const [agents]=await conn.execute<RowDataPacket[]>('SELECT id,agent_status FROM re_agents WHERE id=? AND organization_id=? AND deleted_at IS NULL FOR UPDATE',[agentId,organizationId]);
  const [areas]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_site_areas WHERE id=? AND organization_id=? AND deleted_at IS NULL FOR UPDATE',[siteAreaId,organizationId]);
  if(!agents[0]||!areas[0]){await conn.rollback();return reply({error:'Agent or site area not found in this organisation'},404);}
  if(String(agents[0].agent_status).toUpperCase()!=='ACTIVE'){await conn.rollback();return reply({error:'Only active agents can be assigned to a site area'},409);}
  const assignedFrom = body.assigned_from == null ? null : String(body.assigned_from);
  const assignedUntil = body.assigned_until == null ? null : String(body.assigned_until);
  const mappingValues: [number, number, number, string | null, string | null] = [organizationId, agentId, siteAreaId, assignedFrom, assignedUntil];
  await conn.execute<ResultSetHeader>(
   'INSERT INTO re_agent_area_mapping (organization_id,agent_id,site_area_id,assigned_from,assigned_until,is_active) VALUES (?,?,?,?,?,1) ON DUPLICATE KEY UPDATE assigned_until=VALUES(assigned_until),is_active=1',
   mappingValues
  );
  await conn.commit();return reply({message:'Agent assigned to site area',agent_id:agentId,site_area_id:siteAreaId},201);
 } catch(error){await conn.rollback();return fail(error);} finally{conn.release();}
}
