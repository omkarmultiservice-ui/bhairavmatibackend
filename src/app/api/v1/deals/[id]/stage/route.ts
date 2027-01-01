import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, id, org, readBody, reply } from '@/lib/api';
import type { RowDataPacket } from 'mysql2';
export const runtime = 'nodejs';

export async function GET(req:NextRequest,ctx:{params:Promise<{id:string}>}) {
  const denied=guard(req);if(denied)return denied;const organizationId=org(req);if(!organizationId)return reply({error:'x-organization-id required'},400);
  const dealId=id((await ctx.params).id);if(!dealId)return reply({error:'Invalid deal id'},400);
  try {
    const [deals]=await pool.execute<RowDataPacket[]>(`SELECT d.id,d.deal_code,d.deal_type,d.deal_status,d.current_stage_id,d.customer_id,d.property_id,d.assigned_employee_id,d.primary_agent_id,d.agreed_amount,d.opened_at,s.stage_code,s.stage_name,s.stage_order,s.is_terminal,c.full_name AS customer_name,p.property_title,sa.area_name AS site_area_name,e.full_name AS employee_name,a.full_name AS agent_name FROM re_deals d LEFT JOIN re_deal_stages s ON s.id=d.current_stage_id LEFT JOIN re_customers c ON c.id=d.customer_id LEFT JOIN re_properties p ON p.id=d.property_id LEFT JOIN re_site_areas sa ON sa.id=d.site_area_id AND sa.organization_id=d.organization_id LEFT JOIN re_employees e ON e.id=d.assigned_employee_id LEFT JOIN re_agents a ON a.id=d.primary_agent_id WHERE d.id=? AND d.organization_id=? AND d.deleted_at IS NULL`,[dealId,organizationId]);
    if(!deals[0])return reply({error:'Deal not found'},404);
    const [history]=await pool.execute<RowDataPacket[]>(`SELECT h.id,h.from_stage_id,h.to_stage_id,h.changed_by,h.change_reason,h.changed_at,fs.stage_name AS from_stage_name,ts.stage_name AS to_stage_name FROM re_deal_stage_history h LEFT JOIN re_deal_stages fs ON fs.id=h.from_stage_id LEFT JOIN re_deal_stages ts ON ts.id=h.to_stage_id WHERE h.deal_id=? ORDER BY h.changed_at DESC,h.id DESC`,[dealId]);
    const [activities]=await pool.execute<RowDataPacket[]>('SELECT id,activity_type,subject,performed_by,activity_at FROM re_deal_activities WHERE deal_id=? ORDER BY activity_at DESC,id DESC LIMIT 100',[dealId]);
    return reply({deal:deals[0],history,activities});
  } catch(error){return fail(error);}
}

export async function POST(req:NextRequest,ctx:{params:Promise<{id:string}>}) {
  const denied=guard(req);if(denied)return denied;const organizationId=org(req);if(!organizationId)return reply({error:'x-organization-id required'},400);
  const dealId=id((await ctx.params).id),body=await readBody(req),targetStageId=id(body?.target_stage_id),action=String(body?.action||'').toUpperCase();
  if(!dealId||!body||(!targetStageId&&!['HOLD','RESUME'].includes(action)))return reply({error:'deal id and target_stage_id (or HOLD/RESUME action) are required'},400);
  const reason=typeof body.reason==='string'?body.reason.trim().slice(0,2000):'';
  if(!reason)return reply({error:'A reason is required for every stage transition'},400);
  const changedBy=id(body.changed_by),conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows]=await conn.execute<RowDataPacket[]>('SELECT * FROM re_deals WHERE id=? AND organization_id=? AND deleted_at IS NULL FOR UPDATE',[dealId,organizationId]);
    const deal=rows[0];if(!deal){await conn.rollback();return reply({error:'Deal not found'},404);}
    if(['COMPLETED','LOST','CANCELLED'].includes(String(deal.deal_status).toUpperCase())){await conn.rollback();return reply({error:'Terminal deals cannot be changed'},409);}
    if(String(deal.deal_status).toUpperCase()==='ON_HOLD'&&action!=='RESUME'){await conn.rollback();return reply({error:'Resume the deal before changing its stage'},409);}
    if(action==='HOLD'||action==='RESUME') {
      if(action==='HOLD'&&String(deal.deal_status).toUpperCase()==='ON_HOLD'){await conn.rollback();return reply({error:'Deal is already on hold'},409);}
      if(action==='RESUME'&&String(deal.deal_status).toUpperCase()!=='ON_HOLD'){await conn.rollback();return reply({error:'Deal is not on hold'},409);}
      const status=action==='HOLD'?'ON_HOLD':'OPEN';
      await conn.execute('UPDATE re_deals SET deal_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND organization_id=?',[status,dealId,organizationId]);
      await conn.execute('INSERT INTO re_deal_activities (deal_id,activity_type,subject,performed_by,activity_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',[dealId,action,`Deal ${action.toLowerCase()}: ${reason}`,changedBy]);
      await conn.commit();return reply({message:`Deal ${action.toLowerCase()} successfully`,deal_id:dealId,deal_status:status});
    }
    const [targetRows]=await conn.execute<RowDataPacket[]>('SELECT * FROM re_deal_stages WHERE id=? AND deal_type=? AND is_active=1',[targetStageId,deal.deal_type]);
    const target=targetRows[0];if(!target){await conn.rollback();return reply({error:'Target stage is not active for this deal type'},400);}
    if(Number(target.id)===Number(deal.current_stage_id)){await conn.rollback();return reply({error:'Deal is already in this stage'},409);}
    const [currentRows]=await conn.execute<RowDataPacket[]>('SELECT stage_order FROM re_deal_stages WHERE id=?',[deal.current_stage_id]);
    const currentOrder=Number(currentRows[0]?.stage_order||0),targetOrder=Number(target.stage_order);
    const terminal=['COMPLETED','LOST','CANCELLED'].includes(String(target.stage_code).toUpperCase());
    if(!terminal&&targetOrder!==currentOrder+10){await conn.rollback();return reply({error:'Stages must be completed in sequence; choose the next stage'},409);}
    if(String(target.stage_code).toUpperCase()==='NEGOTIATION') {
      const [areaEligibility]=await conn.execute<RowDataPacket[]>('SELECT m.id FROM re_agent_area_mapping m INNER JOIN re_agents a ON a.id=m.agent_id AND a.organization_id=? INNER JOIN re_site_areas sa ON sa.id=m.site_area_id AND sa.organization_id=? WHERE m.agent_id=? AND m.site_area_id=? AND m.is_active=1 AND (m.assigned_until IS NULL OR m.assigned_until>=CURRENT_DATE()) LIMIT 1',[organizationId,organizationId,deal.primary_agent_id,deal.site_area_id]);
      if(!areaEligibility[0]){await conn.rollback();return reply({error:'Primary agent is not assigned to this property site area'},409);}
      const [activeEmployee]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_employees WHERE id=? AND organization_id=? AND employment_status=\'ACTIVE\' AND deleted_at IS NULL',[deal.assigned_employee_id,organizationId]);
      const [activeAgent]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_agents WHERE id=? AND organization_id=? AND agent_status=\'ACTIVE\' AND verification_status=\'VERIFIED\' AND deleted_at IS NULL',[deal.primary_agent_id,organizationId]);
      if(!activeEmployee[0]||!activeAgent[0]){await conn.rollback();return reply({error:'Assigned employee or agent is no longer eligible'},409);}
      for(const resource of [{type:'EMPLOYEE',resourceId:Number(deal.assigned_employee_id)},{type:'AGENT',resourceId:Number(deal.primary_agent_id)}]) {
        await conn.execute('INSERT IGNORE INTO re_deal_resource_active_locks (organization_id,resource_type,resource_id,deal_id,lock_status,locked_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)',[organizationId,resource.type,resource.resourceId,dealId,'ACTIVE']);
        const [locks]=await conn.execute<RowDataPacket[]>('SELECT id,deal_id,lock_status FROM re_deal_resource_active_locks WHERE organization_id=? AND resource_type=? AND resource_id=? FOR UPDATE',[organizationId,resource.type,resource.resourceId]);
        if(locks[0]&&String(locks[0].lock_status)==='ACTIVE'&&Number(locks[0].deal_id)!==dealId){await conn.rollback();return reply({error:`${resource.type} is already locked by another active deal`,resource_id:resource.resourceId},409);}
        await conn.execute('UPDATE re_deal_resource_active_locks SET deal_id=?,lock_status=\'ACTIVE\',locked_at=CURRENT_TIMESTAMP,released_at=NULL WHERE id=?',[dealId,locks[0].id]);
        await conn.execute('INSERT INTO re_deal_resource_lock_history (organization_id,resource_type,resource_id,deal_id,action,reason) VALUES (?,?,?,?,?,?)',[organizationId,resource.type,resource.resourceId,dealId,'ALLOCATED','Deal entered negotiation']);
      }
    }
    const nextStatus=terminal?String(target.stage_code).toUpperCase():'OPEN';
    await conn.execute('UPDATE re_deals SET current_stage_id=?,deal_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND organization_id=?',[targetStageId,nextStatus,dealId,organizationId]);
    await conn.execute('INSERT INTO re_deal_stage_history (deal_id,from_stage_id,to_stage_id,changed_by,change_reason,changed_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)',[dealId,deal.current_stage_id,targetStageId,changedBy,reason]);
    await conn.execute('INSERT INTO re_deal_activities (deal_id,activity_type,subject,performed_by,activity_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',[dealId,'STAGE_CHANGED',`Moved to ${target.stage_name}: ${reason}`,changedBy]);
    if(terminal) {
      for(const resource of [{type:'EMPLOYEE',resourceId:Number(deal.assigned_employee_id)},{type:'AGENT',resourceId:Number(deal.primary_agent_id)}]) {
        const [locks]=await conn.execute<RowDataPacket[]>('SELECT id FROM re_deal_resource_active_locks WHERE organization_id=? AND resource_type=? AND resource_id=? AND deal_id=? AND lock_status=\'ACTIVE\' FOR UPDATE',[organizationId,resource.type,resource.resourceId,dealId]);
        if(locks[0]){await conn.execute('UPDATE re_deal_resource_active_locks SET lock_status=\'RELEASED\',released_at=CURRENT_TIMESTAMP WHERE id=?',[locks[0].id]);await conn.execute('INSERT INTO re_deal_resource_lock_history (organization_id,resource_type,resource_id,deal_id,action,reason) VALUES (?,?,?,?,?,?)',[organizationId,resource.type,resource.resourceId,dealId,'RELEASED',`Deal ${target.stage_code}`]);}
      }
    }
    await conn.commit();return reply({message:'Deal stage updated',deal_id:dealId,stage:target.stage_code,deal_status:nextStatus});
  } catch(error){await conn.rollback();return fail(error);} finally{conn.release();}
}
