import {evaluate,scan,SYMBOLS,TFS} from '../cloudflare/worker.mjs';
import worker from '../cloudflare/worker.mjs';
import assert from 'node:assert/strict';
assert.deepEqual(SYMBOLS,['BTCUSDT','ETHUSDT']);
assert.deepEqual(TFS,['15m','1h','4h']);
assert.equal(evaluate([]),null);
const flat=Array.from({length:100},(_,i)=>({t:i*900000,o:100,h:101,l:99,c:100}));
assert.equal(evaluate(flat),null);
function signalCandles(tf){
 const period={'15m':900000,'1h':3600000,'4h':14400000}[tf];
 const end=Math.floor(Date.now()/period)*period-period;
 const rows=[];
 for(let i=0;i<100;i++){
   let c=i<78?100:100+(i-78); if(i===99)c=108;
   const o=i===0?100:rows[i-1].c;
   rows.push({t:end-(99-i)*period,o,h:Math.max(o,c)+.3,l:Math.min(o,c)-.3,c});
 }
 return rows;
}
const sample=signalCandles('15m');
const s=evaluate(sample);
assert(s && s.side==='SHORT','RSI reversal sample should yield a SHORT candidate');
assert(s.stop>s.entry && s.tp<s.entry);
let messages=[];
const state=new Map();
const env={
  TELEGRAM_BOT_TOKEN:'TEST_TOKEN',TELEGRAM_CHAT_ID:'TEST_CHAT',
  SIGNAL_STATE:{get:async(k,type)=>{const v=state.get(k);return type==='json'&&v?JSON.parse(v):v||null},put:async(k,v)=>{state.set(k,v)}}
};
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options={})=>{
 const u=String(url);
 if(u.includes('api.telegram.org')){messages.push(JSON.parse(options.body));return {ok:true,status:200,json:async()=>({ok:true})}}
 if(u.includes('/klines?')){
  const p=new URL(u).searchParams;const tf=p.get('interval');
  const cs=signalCandles(tf);
  const data=cs.map(x=>[x.t,String(x.o),String(x.h),String(x.l),String(x.c),'10',x.t+({'15m':900000,'1h':3600000,'4h':14400000}[tf])-1]);
  return {ok:true,status:200,json:async()=>data};
 }
 throw Error('unexpected fetch: '+u);
};
try{
 const first=await scan(env);
 assert.equal(first.checked,6);
 assert.equal(first.errors.length,0);
 assert.equal(first.signals,6);
 assert.equal(messages.length,6);
 const second=await scan(env);
 assert.equal(second.signals,0,'same candle should not alert twice');
 assert.equal(messages.length,6);
 const resp=await worker.fetch(new Request('https://example.workers.dev/api/health'),env);
 assert.equal(resp.status,200);
 assert.equal((await resp.json()).telegramConfigured,true);
 const status=await worker.fetch(new Request('https://example.workers.dev/api/status'),env);
 assert.equal(status.status,200);
 assert.equal((await status.json()).latestSignals.length,6);
 // Sending failed: do not claim success or mark as sent
 const failEnv={...env,SIGNAL_STATE:{get:async()=>null,put:async()=>{throw Error('should not be called')}}};
 const saved=globalThis.fetch;
 globalThis.fetch=async(url,opts={})=>String(url).includes('api.telegram.org')?{ok:false,status:500,json:async()=>({ok:false,description:'test rejection'})}:saved(url,opts);
 const failure=await scan(failEnv);
 assert.equal(failure.signals,0);
 assert(failure.errors.length>=6);
}finally{globalThis.fetch=originalFetch}
console.log('PASS: 6 combinations, candidate, deduplication, failure, health, and public status.');
