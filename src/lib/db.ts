import mysql, { type Pool } from 'mysql2/promise';
type G = typeof globalThis & { __bhairavPool?: Pool }; const g = globalThis as G;
function makePool(): Pool {
  for (const k of ['DATABASE_HOST','DATABASE_NAME','DATABASE_USER','DATABASE_PASSWORD']) if (!process.env[k]) throw new Error('Missing '+k);
  return mysql.createPool({host:process.env.DATABASE_HOST,port:Number(process.env.DATABASE_PORT||4000),database:process.env.DATABASE_NAME,user:process.env.DATABASE_USER,password:process.env.DATABASE_PASSWORD,ssl:process.env.DATABASE_SSL==='false'?undefined:{minVersion:'TLSv1.2',rejectUnauthorized:true},waitForConnections:true,connectionLimit:Math.min(Math.max(Number(process.env.DATABASE_POOL_MAX||5),1),10),queueLimit:50,connectTimeout:10000,enableKeepAlive:true,keepAliveInitialDelay:0,dateStrings:true});
}
export const pool = g.__bhairavPool ?? (g.__bhairavPool = makePool());
