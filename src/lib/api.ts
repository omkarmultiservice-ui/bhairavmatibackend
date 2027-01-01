import { NextRequest, NextResponse } from 'next/server';
export const reply=(v:unknown,s=200)=>NextResponse.json(v,{status:s,headers:{'Cache-Control':'no-store'}});
export function guard(req:NextRequest){const key=process.env.BACKEND_API_TOKEN;if(!key)return reply({error:'API authentication is not configured'},503);const got=(req.headers.get('authorization')||'').replace(/^Bearer\\s+/i,'');if(got.length!==key.length)return reply({error:'Unauthorized'},401);let x=0;for(let i=0;i<key.length;i++)x|=key.charCodeAt(i)^got.charCodeAt(i);return x===0?null:reply({error:'Unauthorized'},401);}
export function org(req:NextRequest){const n=Number(req.headers.get('x-organization-id'));return Number.isSafeInteger(n)&&n>0?n:null;}
export function id(v:unknown){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;}
export async function readBody(req:NextRequest){try{const v=await req.json();return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}}
export function fail(e:unknown){console.error('BhairavMati API error:',e instanceof Error?e.message:'unknown');return reply({error:'Internal server error'},500);}
