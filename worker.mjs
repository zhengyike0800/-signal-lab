// Signal Lab v0.3 — Cloudflare scheduled Worker
// Requires Cloudflare KV binding SIGNAL_STATE and secrets TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID.
// Never put a bot token, exchange keys, or private credentials in the browser repository.
export const SYMBOLS = ['BTCUSDT', 'ETHUSDT'];
export const TFS = ['15m','1h','4h'];
const PERIOD_MS = {'15m':900000,'1h':3600000,'4h':14400000};
const H = {'content-type':'application/json; charset=utf-8','access-control-allow-origin':'*','cache-control':'no-store'};
function rsi(v,p=14){
 if(v.length<=p)return null;
 let gain=0,loss=0;
 for(let i=1;i<=p;i++){let d=v[i]-v[i-1];gain+=Math.max(d,0);loss+=Math.max(-d,0)}
 gain/=p;loss/=p;
 let value=loss?100-100/(1+gain/loss):100;
 for(let i=p+1;i<v.length;i++){let d=v[i]-v[i-1];gain=(gain*(p-1)+Math.max(d,0))/p;loss=(loss*(p-1)+Math.max(-d,0))/p;value=loss?100-100/(1+gain/loss):100}
 return value;
}
function atr(cs,p=14){
 if(cs.length<p+2)return null;
 let tr=[];
 for(let i=1;i<cs.length;i++){let x=cs[i],y=cs[i-1];tr.push(Math.max(x.h-x.l,Math.abs(x.h-y.c),Math.abs(x.l-y.c)))}
 let v=tr.slice(0,p).reduce((a,b)=>a+b,0)/p;
 for(let i=p;i<tr.length;i++)v=(v*(p-1)+tr[i])/p;
 return v;
}
export function evaluate(candles){
 if(!Array.isArray(candles)||candles.length<40)return null;
 const vals=candles.map(x=>x.c),current=candles.at(-1),previousRsi=rsi(vals.slice(0,-1)),currentRsi=rsi(vals),a=atr(candles);
 if(!Number.isFinite(a)||a<=0)return null;
 const last20=candles.slice(-21,-1),high=Math.max(...last20.map(x=>x.h)),low=Math.min(...last20.map(x=>x.l));
 let side=null,stop=null;
 if(previousRsi>=70&&currentRsi<70&&current.c<current.o&&current.h>=high-.6*a){side='SHORT';stop=Math.max(high,current.h)+.25*a}
 else if(previousRsi<=30&&currentRsi>30&&current.c>current.o&&current.l<=low+.6*a){side='LONG';stop=Math.min(low,current.l)-.25*a}
 if(!side)return null;
 const dist=Math.abs(stop-current.c);if(!(dist>0))return null;
 return {side,entry:current.c,stop,tp:side==='LONG'?current.c+2*dist:current.c-2*dist,rsi:currentRsi,atr:a,time:current.t};
}
async function candles(symbol,tf){
 const q=new URLSearchParams({symbol,interval:tf,limit:'220'});
 const targets=[['Binance futures',`https://fapi.binance.com/fapi/v1/klines?${q}`],['Binance spot fallback',`https://data-api.binance.vision/api/v3/klines?${q}`]];
 let failures=[];
 for(const [source,url] of targets){
  try{
   const res=await fetch(url,{signal:AbortSignal.timeout(12000)});
   if(!res.ok)throw new Error('HTTP '+res.status);
   const data=await res.json();if(!Array.isArray(data)||data.length<40||!Array.isArray(data[0]))throw new Error('bad kline response');
   const now=Date.now();const rows=data.filter(x=>Array.isArray(x)&&Number(x[6])<now).map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4]}));
   if(rows.some(x=>![x.t,x.o,x.h,x.l,x.c].every(Number.isFinite)||x.h<x.l||x.c<=0))throw Error('invalid candle values');
   if(rows.length<40)throw new Error('few closed candles');
   return {rows,source};
  }catch(e){failures.push(source+': '+String(e.message).slice(0,80))}
 }
 throw Error(failures.join('; '));
}
const num=x=>Number(x).toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2});
async function sendMessage(env,text){
 if(!env.TELEGRAM_BOT_TOKEN||!env.TELEGRAM_CHAT_ID)throw Error('Telegram secrets not configured');
 const url=`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
 const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text,disable_web_page_preview:true})});
 const data=await r.json().catch(()=>({}));if(!r.ok||!data.ok)throw Error('Telegram sendMessage failed: '+r.status+' '+String(data.description||''));
}
export async function scan(env){
 if(!env.SIGNAL_STATE)throw Error('KV binding SIGNAL_STATE missing');
 const result={checked:0,signals:0,errors:[],at:new Date().toISOString()};
 for(const symbol of SYMBOLS)for(const tf of TFS){
  try{
   const x=await candles(symbol,tf);result.checked++;
   const last=x.rows.at(-1);
   // Don't alert for old candles on a delayed or stale feed.
   if(Date.now()-(last.t+PERIOD_MS[tf])>PERIOD_MS[tf]*2)continue;
   const sig=evaluate(x.rows);if(!sig)continue;
   const key=`signal:${symbol}:${tf}:${sig.time}:${sig.side}`;
   if(await env.SIGNAL_STATE.get(key))continue;
   const text=`📊 Signal Lab｜研究候選（非自動下單）\n幣種：${symbol}｜${tf}\n方向：${sig.side==='SHORT'?'做空':'做多'}\n資料：${x.source}\nK 線開盤 UTC：${new Date(sig.time).toISOString()}\n參考進場（收盤價）：${num(sig.entry)}\n參考止損：${num(sig.stop)}\n參考止盈（2R）：${num(sig.tp)}\nRSI(14)：${num(sig.rsi)}\n⚠️ 僅研究參考；未計手續費、滑價或事件風險。`;
   // Save only after a confirmed successful send; later scans retry failed notifications.
   await sendMessage(env,text);
   await env.SIGNAL_STATE.put(key,'sent',{expirationTtl:60*60*24*45});
   await env.SIGNAL_STATE.put('latest:'+symbol+':'+tf,JSON.stringify({symbol,tf,source:x.source,...sig,notifiedAt:new Date().toISOString()}));
   result.signals++;
  }catch(e){result.errors.push(`${symbol} ${tf}: ${String(e.message).slice(0,180)}`)}
 }
 try{await env.SIGNAL_STATE.put('lastScan',JSON.stringify(result))}catch(e){result.errors.push('state: '+e.message)}
 return result;
}
export default {
 async scheduled(event,env,ctx){ctx.waitUntil(scan(env).then(r=>console.log(JSON.stringify(r))).catch(e=>console.error(e)))},
 async fetch(request,env){
  const u=new URL(request.url);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{...H,'access-control-allow-methods':'GET, OPTIONS'}});
  if(request.method!=='GET')return new Response(JSON.stringify({error:'GET only'}),{status:405,headers:H});
  if(u.pathname==='/api/health')return new Response(JSON.stringify({app:'Signal Lab',version:'1.0',status:'worker-online',telegramConfigured:Boolean(env.TELEGRAM_BOT_TOKEN&&env.TELEGRAM_CHAT_ID),kvConfigured:Boolean(env.SIGNAL_STATE),note:'worker-online does not mean alerts or market data are working'}),{headers:H});
  if(u.pathname==='/api/status'){
   if(!env.SIGNAL_STATE)return new Response(JSON.stringify({error:'KV is not configured'}),{status:503,headers:H});
   const last=await env.SIGNAL_STATE.get('lastScan','json');
   const latest=(await Promise.all(SYMBOLS.flatMap(symbol=>TFS.map(async tf=>await env.SIGNAL_STATE.get('latest:'+symbol+':'+tf,'json'))))).filter(Boolean);
   return new Response(JSON.stringify({lastScan:last,latestSignals:latest,notice:'Historical notifications only; no guaranteed performance.'}),{headers:H});
  }
  return new Response(JSON.stringify({error:'Not found',paths:['/api/health','/api/status']}),{status:404,headers:H});
 }
};
