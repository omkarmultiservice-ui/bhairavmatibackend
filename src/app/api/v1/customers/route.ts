import { NextRequest } from 'next/server';
import { pool } from '@/lib/db';
import { fail, guard, org, readBody, reply } from '@/lib/api';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
export const runtime = 'nodejs';
const fields = ['customer_code','customer_type','full_name','phone','alternate_phone','email','address','city','notes','customer_status'];
export async function GET(req: NextRequest) {
  const denied=guard(req); if(denied)return denied; const organizationId=org(req);
  if(!organizationId)return reply({error:'x-organization-id required'},400);
  try { const [rows]=await pool.execute<RowDataPacket[]>('SELECT id,customer_code,customer_type,full_name,phone,email,city,customer_status FROM re_customers WHERE organization_id=? AND deleted_at IS NULL ORDER BY full_name LIMIT 200',[organizationId]); return reply({data:rows}); }
  catch(error){return fail(error);}
}
export async function POST(req: NextRequest) {
  const denied=guard(req); if(denied)return denied; const organizationId=org(req);
  if(!organizationId)return reply({error:'x-organization-id required'},400);
  const body=await readBody(req); if(!body||typeof body.full_name!=='string'||!body.full_name.trim())return reply({error:'full_name is required'},400);
  const keys=Object.keys(body); const invalid=keys.filter(k=>!fields.includes(k)); if(invalid.length)return reply({error:'Unsupported customer fields',fields:invalid},400);
  try { const [result]=await pool.execute<ResultSetHeader>(`INSERT INTO re_customers (organization_id,${keys.map(k=>'`'+k+'`').join(',')}) VALUES (?,${keys.map(()=>'?').join(',')})`,[organizationId,...keys.map(k=>body[k])] as any[]);
    return reply({id:result.insertId,message:'Customer created'},201); } catch(error){return fail(error);}
}
