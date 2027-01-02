import { NextRequest, NextResponse } from 'next/server';
export const reply=(v:unknown,s=200)=>NextResponse.json(v,{status:s,headers:{'Cache-Control':'no-store'}});
// TEMPORARY DEVELOPMENT MODE: API authentication is disabled.
export function guard(_req:NextRequest){return null;}
// All requests are scoped to the configured development organisation.
export function org(_req:NextRequest){return 1;}
export function id(v:unknown){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;}
export async function readBody(req:NextRequest){try{const v=await req.json();return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;}catch{return null;}}
export function fail(e:unknown){console.error('BhairavMati API error:',e instanceof Error?e.message:'unknown');return reply({error:'Internal server error'},500);}
