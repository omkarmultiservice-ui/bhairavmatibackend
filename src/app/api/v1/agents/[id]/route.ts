import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, id, org, readBody, reply } from '@/lib/api';
import type { ResultSetHeader } from 'mysql2';
export const runtime='nodejs';
const fields=['agent_code','full_name','agency_name','agent_type','phone','alternate_phone','email','registration_number','rera_state','operating_city','specialization','commission_type','commission_rate','verification_status','agent_status','assigned_employee_id','notes'];
export async function PATCH(req:NextRequest,ctx:{params:Promise<{id:string}>}) {
 const denied=guard(req);if(denied)return denied;const organizationId=org(req);if(!organizationId)return reply({error:'x-organization-id required'},400);
 const agentId=id((await ctx.params).id),body=await readBody(req);if(!agentId||!body)return reply({error:'Valid agent id and JSON body required'},400);
 const invalid=Object.keys(body).filter(k=>!fields.includes(k)&&!['id','organization_id','created_at','updated_at','deleted_at'].includes(k));const keys=Object.keys(body).filter(k=>fields.includes(k));if(!keys.length||invalid.length)return reply({error:'Invalid or empty agent fields',fields:invalid},400);
 try {
  const [result]=await pool.execute<ResultSetHeader>(`UPDATE re_agents SET ${keys.map(k=>'`'+k+'`=?').join(',')},updated_at=CURRENT_TIMESTAMP WHERE id=? AND organization_id=? AND deleted_at IS NULL`,[...keys.map(k=>body[k]),agentId,organizationId] as any[]);
  if(!result.affectedRows)return reply({error:'Agent not found'},404);
  return reply({message:'Agent updated',id:agentId});
 } catch(error){return fail(error);}
}
