(function(){
'use strict';
const API='https://biquote.io/api';
const $=id=>document.getElementById(id);
function updateChartClock(){const el=$('chartClock');if(!el)return;el.textContent=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date())+' IST';}
function updateChartDataRange(){
 const chartEl=$('marketChart');if(!chartEl||!chartEl.parentElement)return;
 if(!state.chartRangeElement){
  const range=document.createElement('div');
  range.id='chartDataRange';
  range.style.cssText='display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;margin:0 0 9px;padding:9px 12px;border:1px solid rgba(216,182,108,.22);border-radius:8px;background:rgba(10,17,27,.72);color:#d8c79f;font:600 11px/1.5 system-ui,sans-serif;letter-spacing:.035em;';
  chartEl.parentElement.insertBefore(range,chartEl);
  state.chartRangeElement=range;
 }
 const bars=state.chartData||[];
 if(!bars.length){state.chartRangeElement.textContent='DATA RANGE · Waiting for chart candles…';return}
 const first=bars[0];
 let last=bars[bars.length-1];
 if(state.liveCandle&&state.liveCandle.time>last.time)last=state.liveCandle;
 const formatter=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
 const from=formatter.format(new Date(first.time*1000))+' IST';
 const to=formatter.format(new Date(last.time*1000))+' IST';
 const count=bars.length+(state.liveCandle&&!bars.some(bar=>bar.time===state.liveCandle.time)?1:0);
 state.chartRangeElement.textContent='DATA RANGE  ·  FROM: '+from+'  ·  TO: '+to+'  ·  '+count.toLocaleString('en-IN')+' CANDLES';
 state.chartRangeElement.title='Range is based on candles currently loaded in this chart. Times are candle opening times in India Standard Time.';
}
function timeframeSeconds(tf){return ({'1m':60,'5m':300,'15m':900,'1h':3600,'4h':14400})[tf]||60}
function istTime(seconds){return new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(seconds*1000))}
function updateCandleTimer(){const el=$('candleTimer'),tick=state.lastData&&state.lastData.tick,marketClosed=!!(tick&&String(tick.marketState||'').toLowerCase()==='closed'),tickFresh=!!state.lastTickAt&&(Date.now()-state.lastTickAt)<=120000;if(marketClosed||!tickFresh){if(el){el.textContent=marketClosed?'MARKET CLOSED':'WAITING FOR LIVE TICK';el.title=marketClosed?'Market is closed. The candle countdown is paused until live quotes resume.':'No fresh market tick received. The candle countdown is paused.'}if(state.liveTimeNode)state.liveTimeNode.style.display='none';return}if(el){el.textContent='LIVE CANDLE';el.title='Live 1-minute candle countdown'}if(state.liveCandle)refreshLiveCandleMarker();}
const savedMarket=(()=>{try{return localStorage.getItem('ictflow:selected-market')}catch(e){return null}})();
const savedTimeframe=(()=>{try{const tf=localStorage.getItem('ictflow:selected-timeframe');return ['1m','5m','15m','1h','4h'].includes(tf)?tf:'1m'}catch(e){return '1m'}})();
const state={market:['XAUUSD','NAS100','US30','USDJPY','EURUSD','BTCUSD'].includes(savedMarket)?savedMarket:'XAUUSD',tf:savedTimeframe,symbol:null,scan:[],timer:null,chart:null,candleSeries:null,lines:[],lineMap:new Map(),hub:null,subscribedSymbol:null,candleSubscriptions:[],liveCandle:null,chartHasData:false,chartLastTime:null,pendingLiveCandle:null,liveFrame:null,lastPriceLine:null,lastTickAt:0,alertsEnabled:false,alerted:new Set(),overlay:null,chartZones:[],liveMarkerTime:null,liveMarkerText:'',overlayNodes:new Map(),overlayFrame:null,overlayTimer:null,scanning:false,scanRequested:false,xray:null,lastLivePrice:null,lastTickDirection:'WAITING',lastFlowAt:0,flowEvents:[],tickUiFrame:null,pendingTickUi:null,chartReadyForTicks:false,chartData:[],chartRangeElement:null,historyLoading:false,historyReachedStart:false,historyRequestKey:null,restPollBusy:false,lastRestQuoteKey:null};
const candidates={XAUUSD:['XAUUSD'],NAS100:['USTEC','US100','NAS100','NASDAQ100','NDX100','NQ100','NAS100.cash'],US30:['US30','DJI30','DOW30','US30.cash'],USDJPY:['USDJPY'],EURUSD:['EURUSD'],BTCUSD:['BTCUSD']};
const marketLabel=market=>({XAUUSD:'GOLD · XAUUSD',NAS100:'NASDAQ · NAS100',US30:'DOW JONES · US30',USDJPY:'USDJPY · USD / JPY',EURUSD:'EURUSD · EUR / USD',BTCUSD:'BITCOIN · BTCUSD'})[market]||market;
async function get(url, timeoutMs = 10000) {
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), timeoutMs);
 try {
  const response = await fetch(url, {
   cache: 'no-store',
   signal: controller.signal
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
 } catch (error) {
  if (error.name === 'AbortError') {
   throw new Error('Market-data provider timed out after 10 seconds.');
  }
  throw error;
 } finally {
  clearTimeout(timer);
 }
}
function updateLiveTick(tick){
 if(!tick||!tick.symbol||String(tick.symbol).toUpperCase()!==String(state.symbol||'').toUpperCase())return;
 const mid=typeof tick.mid==='number'?tick.mid:(typeof tick.mid==='string'&&tick.mid.trim()!==''?Number(tick.mid):NaN);if(!Number.isFinite(mid))return;
 if(tickIsStale(tick)){$('feedState').textContent='STALE FEED';$('quoteAge').textContent=age(tick.timestamp);return}
 state.lastTickAt=Date.now();queueLiveCandle(mid,tick.timestamp);if(state.liveCandle){state.liveMarkerTime=state.liveCandle.time;state.liveMarkerText=istTime(Math.floor(Date.now()/1000));refreshLiveCandleMarker()}state.pendingTickUi={price:mid,tick};if(state.tickUiFrame===null){state.tickUiFrame=requestAnimationFrame(()=>{state.tickUiFrame=null;const candle=state.pendingLiveCandle;state.pendingLiveCandle=null;if(candle&&state.candleSeries){try{state.candleSeries.update(candle);/* Keep manual price-axis zoom while live candles update. */if(state.lastPriceLine)state.lastPriceLine.applyOptions({price:candle.close})}catch(e){}}const pending=state.pendingTickUi;state.pendingTickUi=null;if(!pending)return;const latest=pending.price,latestTick=pending.tick;const priceEl=$('price'),priceText=fmt(latest);if(priceEl&&priceEl.textContent!==priceText)priceEl.textContent=priceText;updateLiveXray(latest);if(state.lastTickUiDirection!==state.lastTickDirection){state.lastTickUiDirection=state.lastTickDirection;updateTickPressurePanels()}if(latestTick.dayDiffPercent!==undefined&&latestTick.dayDiffPercent!==null){const changeEl=$('change'),changeText=(latestTick.dayDiffPercent>0?'+':'')+Number(latestTick.dayDiffPercent).toFixed(2)+'%',changeColor=Number(latestTick.dayDiffPercent)>=0?'var(--green)':'var(--red)';if(changeEl){if(changeEl.textContent!==changeText)changeEl.textContent=changeText;if(changeEl.style.color!==changeColor)changeEl.style.color=changeColor}}if(latestTick.marketState){const marketEl=$('marketStatus');if(marketEl&&marketEl.textContent!==latestTick.marketState)marketEl.textContent=latestTick.marketState}const ageEl=$('quoteAge'),ageText=latestTick.timestamp?age(latestTick.timestamp):'Live tick received';if(ageEl&&ageEl.textContent!==ageText)ageEl.textContent=ageText;const feedEl=$('feedState');if(feedEl&&feedEl.textContent!=='LIVE STREAM')feedEl.textContent='LIVE STREAM';const updatedEl=$('updated'),updatedText='Tick '+new Date().toLocaleTimeString();if(updatedEl&&updatedEl.textContent!==updatedText)updatedEl.textContent=updatedText})}
}

async function pollLiveQuote(){
 if(!state.symbol||state.restPollBusy)return;
 state.restPollBusy=true;
 try{
  let tick=null;
  // Ask the already-connected SignalR hub for its latest server-side quote.
  // This verifies the connection and refreshes the displayed quote even if
  // the push subscription silently stops delivering events.
  if(state.hub&&window.signalR&&state.hub.state===signalR.HubConnectionState.Connected){
   tick=await state.hub.invoke('GetLatestTick',state.symbol);
  }else{
   tick=await get(API+'/'+encodeURIComponent(state.symbol),7000);
  }
  if(!tick||String(tick.symbol||'').toUpperCase()!==String(state.symbol).toUpperCase())throw new Error('Provider returned no matching live quote.');
  const key=[state.symbol,tick.timestamp??tick.time??'',Number(tick.mid)].join('|');
  if(key!==state.lastRestQuoteKey){
   state.lastRestQuoteKey=key;
   updateLiveTick(tick);
  }else if(tickIsStale(tick)){
   $('feedState').textContent='STALE PROVIDER QUOTE';
   $('quoteAge').textContent=age(tick.timestamp);
  }
 }catch(error){
  const note=$('feedNote');
  if(note)note.textContent='Live quote check failed: '+String(error&&error.message||error)+' · Keeping last confirmed candles.';
  if(state.hub&&window.signalR&&state.hub.state!==signalR.HubConnectionState.Connected){
   $('feedState').textContent='STREAM DISCONNECTED · RECONNECTING';
  }
 }finally{state.restPollBusy=false}
}

function queueLiveCandle(price,timestamp){
 if(!state.chartReadyForTicks)return;
 const stamp=epochMs(timestamp??Date.now());if(!Number.isFinite(stamp))return;
 const duration=timeframeSeconds(state.tf),time=Math.floor(stamp/1000/duration)*duration;
 if(state.chartLastTime!==null&&time<state.chartLastTime)return;
 const isNewCandle=!state.liveCandle||state.liveCandle.time!==time;
 if(isNewCandle){
  const bars=state.lastData&&state.lastData.mtfBars&&state.lastData.mtfBars[state.tf]||[];
  const seed=bars.find(bar=>candleEpochSeconds(bar)===time&&[bar.open,bar.high,bar.low,bar.close].every(v=>Number.isFinite(Number(v))));
  if(seed){
   state.liveCandle={time,open:Number(seed.open),high:Math.max(Number(seed.high),price),low:Math.min(Number(seed.low),price),close:price};
  }else{
   // If the page joins mid-candle and the provider has not supplied its open bar,
   // show a clearly-labelled partial candle from the first tick observed in this tab.
   // The next tick updates it; the first observed price is not claimed as the true session open.
   state.liveCandle={time,open:price,high:price,low:price,close:price,partial:true};
  }
 }else{
  state.liveCandle.high=Math.max(state.liveCandle.high,price);
  state.liveCandle.low=Math.min(state.liveCandle.low,price);
  state.liveCandle.close=price;
 }
 state.chartLastTime=Math.max(state.chartLastTime||time,time);
 /* freshness is measured from receipt time in updateLiveTick */
 state.pendingLiveCandle={...state.liveCandle};
 updateChartDataRange();
 // Overlay geometry changes when a new candle enters the timeline, not on every price tick.
 if(isNewCandle)scheduleChartOverlayRedraw();

}
function refreshLiveCandleMarker(){
 const tick=state.lastData&&state.lastData.tick;
 const marketClosed=!!(tick&&String(tick.marketState||'').toLowerCase()==='closed');
 const liveTickFresh=!!state.lastTickAt&&(Date.now()-state.lastTickAt)<=120000;
 // Never show a wall-clock countdown on a closed market or without a recently confirmed live quote.
 if(marketClosed||!liveTickFresh){
  if(state.liveTimeNode)state.liveTimeNode.style.display='none';
  return;
 }
 if(!state.overlay||!state.chart||!state.candleSeries)return;
 if(!state.liveTimeNode){
  state.liveTimeNode=document.createElement('div');
  state.liveTimeNode.className='live-candle-time';
  state.liveTimeNode.textContent='LIVE';
  state.overlay.appendChild(state.liveTimeNode);
 }
 const candle=state.liveCandle;
 if(!candle||!Number.isFinite(candle.time)||!Number.isFinite(candle.close)){
  state.liveTimeNode.style.display='none';return;
 }
 const x=state.chart.timeScale().timeToCoordinate(candle.time);
 const y=state.candleSeries.priceToCoordinate(candle.close);
 const width=state.overlay.clientWidth,height=state.overlay.clientHeight;
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>width-58||y<0||y>height){
  state.liveTimeNode.style.display='none';return;
 }
 const now=Math.floor(Date.now()/1000),remaining=60-(now%60);
 const label=String(Math.floor(remaining/60)).padStart(2,'0')+':'+String(remaining%60).padStart(2,'0');
 if(state.liveTimeNode.textContent!==label)state.liveTimeNode.textContent=label;
 const left=Math.min(width-126,Math.max(4,x+10));
 const top=Math.min(height-24,Math.max(4,y-13));
 state.liveTimeNode.style.display='block';
 state.liveTimeNode.style.left=left+'px';
 state.liveTimeNode.style.top=top+'px';
}
function setupAlertKey(r){return [state.market,state.tf,r.side,r.type,r.time,Number(r.entry).toFixed(3)].join('|')}
function notifyNewSetups(results){
 if(!state.alertsEnabled)return;
 results.forEach(r=>{
  const key=setupAlertKey(r);if(state.alerted.has(key))return;state.alerted.add(key);
  if(state.alerted.size>300)state.alerted=new Set(Array.from(state.alerted).slice(-150));
  const title=state.market+' '+r.side.toUpperCase()+' ICT setup';
  const body=r.type+' · Entry '+fmt(r.entry)+' · SL '+fmt(r.stop)+' · TP '+fmt(r.target)+' · '+r.rr+' RR';
  if('Notification'in window&&Notification.permission==='granted'){try{new Notification(title,{body,tag:key})}catch(e){}}
  const status=$('alertStatus');if(status)status.textContent='New setup: '+r.type+' · '+new Date().toLocaleTimeString();
 });
}
function updateLiveCandleEvent(candle){
 if(!candle||String(candle.symbol||'').toUpperCase()!==String(state.symbol||'').toUpperCase())return;
 if(candle.interval!==state.tf||!state.chartReadyForTicks||!state.candleSeries)return;
 const bar=normalizeHistoryBar(candle);if(!bar)return;
 const prior=state.chartLastTime;
 if(prior!==null&&bar.time<prior)return;
 const closed={time:bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close};
 try{state.candleSeries.update(closed)}catch(error){return}
 const merged=new Map((state.chartData||[]).map(item=>[item.time,item]));
 merged.set(closed.time,closed);
 state.chartData=Array.from(merged.values()).sort((a,b)=>a.time-b.time);
 updateChartDataRange();
 state.chartLastTime=Math.max(state.chartLastTime||0,closed.time);
 state.liveCandle=null;state.pendingLiveCandle=null;
 if(state.lastPriceLine)state.lastPriceLine.applyOptions({price:closed.close});
 scheduleChartOverlayRedraw();
 const status=$('chartStatus');if(status)status.textContent='LIVE CANDLE CLOSED · '+state.tf.toUpperCase();
 // Re-run ICT analysis after the provider confirms a candle close; never infer a signal from an unfinished bar.
 if(state.candleCloseScanTimer)clearTimeout(state.candleCloseScanTimer);
 state.candleCloseScanTimer=setTimeout(()=>{state.candleCloseScanTimer=null;if(!state.scanning)scan(true);else state.scanRequested=true},900);
}
async function connectLive(symbol){
 if(!window.signalR||!window.signalR.HubConnectionBuilder){$('feedState').textContent='REST SNAPSHOT · LIVE LIBRARY UNAVAILABLE';return}
 if(!state.hub){
  state.hub=new signalR.HubConnectionBuilder().withUrl('https://biquote.io/hubs/tick').withAutomaticReconnect().build();
  state.hub.on('ReceiveTick',payload=>{(Array.isArray(payload)?payload:[payload]).forEach(updateLiveTick)});
  state.hub.on('ReceiveCandle',payload=>{(Array.isArray(payload)?payload:[payload]).forEach(updateLiveCandleEvent)});
  state.hub.onreconnecting(()=>{$('feedState').textContent='STREAM RECONNECTING';state.subscribedSymbol=null;state.candleSubscriptions=[]});
  state.hub.onreconnected(async()=>{state.subscribedSymbol=null;if(state.symbol){try{await connectLive(state.symbol)}catch(error){$('feedState').textContent='STREAM RESUBSCRIBE FAILED · REST SNAPSHOT'}}});
  state.hub.onclose(()=>{$('feedState').textContent='STREAM OFFLINE · REST SNAPSHOT';state.subscribedSymbol=null;state.candleSubscriptions=[]});
 }
 if(state.hub.state!==signalR.HubConnectionState.Connected){
  let lastError=null,connected=false;
  for(let attempt=0;attempt<3&&!connected;attempt++){
   try{await state.hub.start();connected=true}
   catch(error){lastError=error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1000*Math.pow(2,attempt)))}
  }
  if(!connected)throw new Error('Live tick connection failed after 3 attempts: '+String(lastError&&lastError.message||lastError||'unknown connection error'));
 }
 if(state.subscribedSymbol&&state.subscribedSymbol!==symbol){
  try{await state.hub.invoke('Unsubscribe',[state.subscribedSymbol])}catch(error){}
  for(const interval of state.candleSubscriptions){try{await state.hub.invoke('UnsubscribeCandles',[state.subscribedSymbol],interval)}catch(error){}}
  state.subscribedSymbol=null;state.candleSubscriptions=[];
 }
 if(state.subscribedSymbol!==symbol){
  await state.hub.invoke('Subscribe',[symbol]);
  state.subscribedSymbol=symbol;
 }
 // Stream provider-confirmed candle closes for every terminal timeframe.
 for(const interval of ['1m','5m','15m','1h','4h']){
  if(state.candleSubscriptions.includes(interval))continue;
  try{await state.hub.invoke('SubscribeCandles',[symbol],interval);state.candleSubscriptions.push(interval)}
  catch(error){const note=$('feedNote');if(note)note.textContent+=' Candle stream '+interval+' unavailable; live ticks remain active.'}
 }
 $('feedState').textContent='LIVE STREAM · TICKS + CANDLES';
}
function epochMs(value){
 if(typeof value==='number'&&Number.isFinite(value))return value<1e12?value*1000:value;
 if(typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value.trim())){const n=Number(value);return n<1e12?n*1000:n}
 const parsed=Date.parse(value);return Number.isFinite(parsed)?parsed:NaN;
}
function candleEpochSeconds(c){
 const value=c&&(c.openTime??c.time??c.timestamp??c.date??c.datetime);
 const ms=epochMs(value);return Number.isFinite(ms)?Math.floor(ms/1000):NaN;
}
function num(v){return typeof v==='number'&&Number.isFinite(v)?v:null}
function fmt(v){return v==null?'—':v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
function age(ts){if(ts===undefined||ts===null||ts==='')return 'Quote timestamp unavailable';const ms=epochMs(ts);if(!Number.isFinite(ms))return 'Quote timestamp unavailable';let s=Math.max(0,Math.floor((Date.now()-ms)/1000));return s<60?'Quote '+s+'s ago':'Quote '+Math.floor(s/60)+'m ago'}
function tickIsStale(tick){if(!tick)return true;if(tick.stale===true)return true;const rawAge=tick.quoteAgeSeconds,reported=rawAge!==undefined&&rawAge!==null&&rawAge!==''?Number(rawAge):NaN;if(Number.isFinite(reported))return reported>120;const rawTimestamp=tick.timestamp??tick.time??tick.ts??tick.updatedAt??tick.date;if(rawTimestamp===undefined||rawTimestamp===null||rawTimestamp==='')return false;const ms=epochMs(rawTimestamp);return !Number.isFinite(ms)||Date.now()-ms>120000}
async function resolveSymbol(market){
 const aliases=candidates[market];
 if(!aliases)throw Error('Unsupported market selection: '+market+'.');
 try{
  const data=await get(API+'/active');
  const rows=Array.isArray(data)?data:(data.items||data.symbols||[]);
  const names=rows.map(x=>String(x.name||x.symbol||'').toUpperCase());
  const found=aliases.find(x=>names.includes(x));
  if(found)return found;
 }catch(e){}
 // Probe fallback symbols concurrently so one unavailable alias cannot add
 // another 10-second wait to the connection sequence.
 const probes=await Promise.allSettled(aliases.map(async sym=>{
  const quote=await get(API+'/'+encodeURIComponent(sym),7000);
  if(!quote||String(quote.symbol||'').toUpperCase()!==sym||num(quote.mid)===null){
   throw Error('Provider returned an invalid quote for '+sym+'.');
  }
  return sym;
 }));
 const match=probes.find(result=>result.status==='fulfilled');
 if(match)return match.value;
 throw Error('No supported '+market+' symbol was found in the free feed. Checked: '+aliases.join(', ')+'.');
}
function avg(a){return a.reduce((s,x)=>s+x,0)/(a.length||1)}
function getConfirmedPeriodLiquidity(hourlyBars){
 const rows=(hourlyBars||[]).filter(c=>!c.isOpen&&[c.open,c.high,c.low,c.close].every(v=>num(v)!==null)&&c.high>=Math.max(c.open,c.close)&&c.low<=Math.min(c.open,c.close)&&c.high>=c.low)
  .map(c=>({time:candleEpochSeconds(c),high:Number(c.high),low:Number(c.low)})).filter(c=>Number.isFinite(c.time)).sort((a,b)=>a.time-b.time);
 if(!rows.length)return [];
 const days=new Map(),weeks=new Map();
 rows.forEach(c=>{
  const d=new Date(c.time*1000),dayStart=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())/1000;
  const weekDate=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-((d.getUTCDay()+6)%7)));
  const weekStart=weekDate.getTime()/1000;
  const dayKey=dayDateKey(d);
  const weekKey=weekDate.toISOString().slice(0,10);
  const add=(map,key,start)=>{let g=map.get(key);if(!g){g={start,rows:[],high:-Infinity,low:Infinity};map.set(key,g)}g.rows.push(c);g.high=Math.max(g.high,c.high);g.low=Math.min(g.low,c.low)};
  add(days,dayKey,dayStart);add(weeks,weekKey,weekStart);
 });
 const lastDate=new Date(rows[rows.length-1].time*1000),today=dayDateKey(new Date()),latestDataDay=dayDateKey(lastDate);
 const referenceDay=today>latestDataDay?today:latestDataDay;
 const referenceWeekDate=new Date(Date.UTC(...referenceDay.split('-').map((v,i)=>i===1?Number(v)-1:Number(v))));
 const referenceWeek=new Date(Date.UTC(referenceWeekDate.getUTCFullYear(),referenceWeekDate.getUTCMonth(),referenceWeekDate.getUTCDate()-((referenceWeekDate.getUTCDay()+6)%7))).toISOString().slice(0,10);
 const nowSeconds=Math.floor(Date.now()/1000),levels=[];
 const validCoverage=(g,type)=>{
  const times=g.rows.map(x=>x.time).sort((a,b)=>a-b),first=times[0],last=times[times.length-1];
  if(type==='day'){
   if(times.length<20||first>g.start+2*3600||last<g.start+20*3600)return false;
   for(let i=1;i<times.length;i++)if(times[i]-times[i-1]>3*3600)return false;
   return true;
  }
  if(times.length<100||first>g.start+2*3600||last<g.start+4*86400+20*3600)return false;
  for(let i=1;i<times.length;i++)if(times[i]-times[i-1]>72*3600)return false;
  return true;
 };
 days.forEach((g,key)=>{if(key>=referenceDay||!validCoverage(g,'day'))return;const confirmedAt=Math.max(...g.rows.map(x=>x.time))+3600;if(confirmedAt<=nowSeconds){levels.push({type:'PDH',side:'high',price:g.high,confirmedAt,period:key});levels.push({type:'PDL',side:'low',price:g.low,confirmedAt,period:key})}});
 weeks.forEach((g,key)=>{if(key>=referenceWeek||!validCoverage(g,'week'))return;const confirmedAt=Math.max(...g.rows.map(x=>x.time))+3600;if(confirmedAt<=nowSeconds){levels.push({type:'PWH',side:'high',price:g.high,confirmedAt,period:key});levels.push({type:'PWL',side:'low',price:g.low,confirmedAt,period:key})}});
 return levels;
}
function dayDateKey(d){return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0')}
function analyze(bars){
 const liquidityContextBars=arguments[1];
 const b=bars.filter(x=>!x.isOpen&&[x.open,x.high,x.low,x.close].every(v=>num(v)!==null)&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)&&x.high>=x.low).sort((a,b)=>candleEpochSeconds(a)-candleEpochSeconds(b));
 if(b.length<25)throw Error('Not enough completed candles for a reliable scan.');
 const last=b[b.length-1],body=c=>Math.abs(c.close-c.open),range=c=>Math.max(c.high-c.low,Number.EPSILON);
 const periodLiquidity=typeof getConfirmedPeriodLiquidity==='function'?getConfirmedPeriodLiquidity(liquidityContextBars):[];
 const atrAt=i=>avg(b.slice(Math.max(0,i-14),i).map(range));
 // A pivot becomes usable only after its two right-hand candles have closed.
 const pivots=[];
 for(let i=2;i<b.length-2;i++){
  if(b[i].high>b[i-1].high&&b[i].high>b[i-2].high&&b[i].high>=b[i+1].high&&b[i].high>=b[i+2].high)pivots.push({side:'high',price:b[i].high,index:i,confirmedAt:i+2});
  if(b[i].low<b[i-1].low&&b[i].low<b[i-2].low&&b[i].low<=b[i+1].low&&b[i].low<=b[i+2].low)pivots.push({side:'low',price:b[i].low,index:i,confirmedAt:i+2});
 }
 const results=[],confirmations=[],lookbackStart=Math.max(20,b.length-30);
 for(let si=lookbackStart;si<b.length-2;si++){
  const sweep=b[si],atr=atrAt(si),tolerance=Math.max(0.01,atr*0.10),penetration=Math.max(0.01,atr*0.02);
  const pools=[];
  const sweepTime=candleEpochSeconds(sweep);
  const sweepDate=new Date(sweepTime*1000),sweepDay=sweepDate.getUTCFullYear()+'-'+String(sweepDate.getUTCMonth()+1).padStart(2,'0')+'-'+String(sweepDate.getUTCDate()).padStart(2,'0'),sweepWeek=new Date(Date.UTC(sweepDate.getUTCFullYear(),sweepDate.getUTCMonth(),sweepDate.getUTCDate()-((sweepDate.getUTCDay()+6)%7))).toISOString().slice(0,10);
  const eligiblePeriods=periodLiquidity.filter(level=>level.confirmedAt<sweepTime&&(level.type.startsWith('PD')?level.period<sweepDay:level.period<sweepWeek));
  ['PDH','PDL','PWH','PWL'].forEach(type=>{const latest=eligiblePeriods.filter(level=>level.type===type).sort((a,b)=>b.period.localeCompare(a.period))[0];if(!latest)return;
   const alreadyRaided=b.slice(0,si).some(c=>candleEpochSeconds(c)>latest.confirmedAt&&(latest.side==='high'?c.high>latest.price:c.low<latest.price));
   if(!alreadyRaided)pools.push({side:latest.side,level:latest.price,count:1,kind:latest.type,members:[],periodLevel:true,confirmedAt:latest.confirmedAt});
  });
  for(const side of ['high','low']){
   const eligible=pivots.filter(p=>p.side===side&&p.confirmedAt<si&&p.index>=Math.max(0,si-40));
   const used=new Set();
   for(const p of eligible){
    if(used.has(p.index))continue;
    const cluster=eligible.filter(q=>Math.abs(q.price-p.price)<=tolerance);
    cluster.forEach(q=>used.add(q.index));
    const level=avg(cluster.map(q=>q.price));
    pools.push({side,level,count:cluster.length,kind:cluster.length>1?(side==='high'?'EQH':'EQL'):(side==='high'?'Swing High':'Swing Low'),members:cluster});
   }
  }
  // Raid must pierce a previously confirmed swing/EQH/EQL and reclaim its level on close.
  const candidates=[];
  for(const p of pools){
   if(p.side==='low'&&sweep.low<p.level-penetration&&sweep.close>p.level)candidates.push({...p,raidSide:'bullish',extreme:sweep.low});
   if(p.side==='high'&&sweep.high>p.level+penetration&&sweep.close<p.level)candidates.push({...p,raidSide:'bearish',extreme:sweep.high});
  }
  if(!candidates.length)continue;
  candidates.sort((a,b)=>Math.abs(sweep.close-a.level)-Math.abs(sweep.close-b.level));
  const pool=candidates[0],side=pool.raidSide,sweepLevel=pool.level,sweepExtreme=pool.extreme;
  const expiry=Math.min(b.length-1,si+6);
  let confirmed=null;
  for(let j=si+1;j<=expiry;j++){
   const impulse=b[j],before=b.slice(Math.max(0,j-20),j);
   if(before.length<8)continue;
   const avgBody=avg(before.map(body)),atrNow=avg(before.slice(-14).map(range));
   const candleRange=range(impulse),bodyRatio=body(impulse)/candleRange;
   const closeLocation=(impulse.close-impulse.low)/candleRange;
   const displacement=bodyRatio>=0.65&&body(impulse)>=Math.max(avgBody*1.5,atrNow*0.65);
   // MSS must close through the latest relevant, already-confirmed opposing swing.
   const structuralSide=side==='bullish'?'high':'low';
   const structures=pivots.filter(p=>p.side===structuralSide&&p.confirmedAt<j&&p.index<j&&p.index>=Math.max(0,si-20)).sort((a,b)=>b.index-a.index);
   const structure=structures[0];
   if(!structure)continue;
   const closesBeforeBreak=b.slice(structure.confirmedAt+1,j);
   const notAlreadyBroken=side==='bullish'?closesBeforeBreak.every(c=>c.close<=structure.price):closesBeforeBreak.every(c=>c.close>=structure.price);
   const mss=notAlreadyBroken&&(side==='bullish'
    ?displacement&&impulse.close>impulse.open&&closeLocation>=0.75&&impulse.close>structure.price
    :displacement&&impulse.close<impulse.open&&closeLocation<=0.25&&impulse.close<structure.price);
   if(!mss)continue;
   let zone=null,zoneType=null,zoneIndex=j;
   // Three-candle FVG is valid only after the displacement candle has closed.
   if(j>=2&&side==='bullish'&&impulse.low>b[j-2].high){zone=[b[j-2].high,impulse.low];zoneType='Bullish FVG'}
   if(j>=2&&side==='bearish'&&impulse.high<b[j-2].low){zone=[impulse.high,b[j-2].low];zoneType='Bearish FVG'}
   if(!zone){
    // OB is the last opposing candle before the displacement, not an arbitrary nearby candle.
    for(let k=j-1;k>si;k--){
     const c=b[k],opposite=side==='bullish'?c.close<c.open:c.close>c.open;
     if(opposite){zone=[c.low,c.high];zoneType=side==='bullish'?'Bullish order block':'Bearish order block';zoneIndex=k;break}
    }
   }
   if(zone&&zone[1]>zone[0]){
    const nextBar=b[j+1],confirmationTime=nextBar&&nextBar.openTime?nextBar.openTime:(impulse.closeTime||impulse.openTime);
    confirmed={index:j,zone,zoneType,zoneIndex,impulse,sweepLevel,sweepExtreme,side,confirmationTime,structure};
    break;
   }
  }
  if(!confirmed)continue;
  const later=b.slice(confirmed.index+1),zoneInvalid=side==='bullish'?later.some(c=>c.close<confirmed.zone[0]):later.some(c=>c.close>confirmed.zone[1]);
  const sweepInvalid=side==='bullish'?later.some(c=>c.low<sweepExtreme):later.some(c=>c.high>sweepExtreme);
  if(zoneInvalid||sweepInvalid)continue;
  // Preserve the confirmed 5M sweep → displacement → MSS event independently
  // from whether that timeframe has its own 2R–15R liquidity target.
  confirmations.push({side,time:confirmed.confirmationTime,evidence:{sweepIndex:si,mssIndex:confirmed.index}});
  const entry=(confirmed.zone[0]+confirmed.zone[1])/2;
  const touched=later.some(c=>c.low<=entry&&c.high>=entry);
  const buffer=Math.max(atr*0.1,Math.abs(entry)*0.0001);
  const stop=side==='bullish'?sweepExtreme-buffer:sweepExtreme+buffer;
  const risk=Math.abs(entry-stop);if(!Number.isFinite(risk)||risk<=0)continue;
  // Target pivots must already have been confirmed before the MSS candle: no future-pivot lookahead.
  const opposing=side==='bullish'?'high':'low';
  const targets=pivots.filter(p=>p.side===opposing&&p.confirmedAt<confirmed.index&&p.index<confirmed.index&&
   (side==='bullish'?p.price>entry:p.price<entry)&&
   (side==='bullish'?p.price>sweepLevel:p.price<sweepLevel)&&
   // A target pool already raided after confirmation is no longer available liquidity.
   b.slice(p.confirmedAt+1,confirmed.index+1).every(c=>side==='bullish'?c.high<p.price:c.low>p.price))
   .map(p=>p.price).filter(v=>{const rr=Math.abs(v-entry)/risk;return rr>=2&&rr<=15})
   .sort((a,b)=>side==='bullish'?a-b:b-a);
  // No synthetic 2R target: a trade needs a real, opposing liquidity objective.
  const uniqueTargets=targets.filter((v,i,a)=>a.findIndex(x=>Math.abs(x-v)<=Math.max(0.01,atr*0.05))===i);
  if(!uniqueTargets.length)continue;
  const targetLadder=uniqueTargets.slice(0,3),finalTarget=targetLadder[0];
  const status=touched?'ENTRY PRICE TOUCHED':'WAITING FOR RETRACEMENT';
  results.push({
   side,type:confirmed.zoneType+' · '+(side==='bullish'?'Bullish':'Bearish')+' MSS setup',
   zone:confirmed.zone,entry,stop,target:finalTarget,targets:targetLadder,
   targetSource:'Confirmed opposing liquidity ladder (swing + PDH/PDL/PWH/PWL) · nearest valid pool first',
   rr:'1:'+(Math.abs(finalTarget-entry)/risk).toFixed(1),
   score:Math.min(95,78+(touched?3:0)),status,lifecycle:status,
   reason:'Confirmed sequence: '+pool.kind+' raid/reclaim → displacement (body/range '+(body(confirmed.impulse)/range(confirmed.impulse)).toFixed(2)+') → close through confirmed market structure → '+confirmed.zoneType+'. '+(touched?'Price has revisited the zone.':'Awaiting a retracement; no fill is implied.'),
   evidence:{sweepIndex:si,mssIndex:confirmed.index,zoneIndex:confirmed.zoneIndex,sweepLevel,sweepExtreme,liquidityPoolType:pool.kind,liquidityPoolTouches:pool.count,structureLevel:confirmed.structure.price,structurePivotIndex:confirmed.structure.index,displacementBodyRatio:body(confirmed.impulse)/(avg(b.slice(Math.max(0,confirmed.index-20),confirmed.index).map(body))||1),displacementBodyRangeRatio:body(confirmed.impulse)/range(confirmed.impulse)},
   time:confirmed.confirmationTime
  });
  si=expiry;
 }
 const latestBySide={};results.sort((a,b)=>b.evidence.mssIndex-a.evidence.mssIndex).forEach(r=>{if(!latestBySide[r.side])latestBySide[r.side]=r});
 const qualified=Object.values(latestBySide);
 const prior=b.slice(-21,-1),hi=Math.max(...prior.map(x=>x.high)),lo=Math.min(...prior.map(x=>x.low));
 return {bars:b,last,results:qualified,confirmations,bias:last.close>avg(b.slice(-20).map(x=>x.close))?'Bullish':last.close<avg(b.slice(-20).map(x=>x.close))?'Bearish':'Neutral',hi,lo};
}
function applyMtfEntryGate(analysis,mtf){
  const direction=m=>{
   if(!m)return 'neutral';
   const x=m.xray||{},breakSide=String(x.breakSide||'').toLowerCase();
   if(breakSide==='bullish'||breakSide==='bearish')return breakSide;
   const trend=String(x.priorTrend||'').toLowerCase();
   if(trend==='bullish'||trend==='bearish')return trend;
   const structure=String(m.structure||'').toLowerCase();
   if(structure.startsWith('bullish'))return 'bullish';
   if(structure.startsWith('bearish'))return 'bearish';
   const bias=String(m.bias||'').toLowerCase();
   return bias==='bullish'||bias==='bearish'?bias:'neutral';
  };
  const overlaps=(a,b)=>Array.isArray(a)&&a.length===2&&b&&Number.isFinite(b.low)&&Number.isFinite(b.high)&&Math.min(a[1],b.high)>=Math.max(a[0],b.low);
  const diagnostics={candidateSetups:analysis.results.length,mtfPassed:0,rejected:{'4H/1H alignment':0,'15M POI':0,'5M confirmation':0},targetCandidates:0,rejectedNoLiquidityTarget:0,finalSetups:0};
  const reject=reason=>{diagnostics.rejected[reason]=(diagnostics.rejected[reason]||0)+1;return false};
  analysis.results=analysis.results.filter(r=>{
   const signalTime=Date.parse(r.time),h4=direction(mtf['4h']),h1=direction(mtf['1h']);
   if(!Number.isFinite(signalTime)||h4!==r.side||h1!==r.side){
    r.mtfText='Rejected: 4H major bias or 1H structure is not aligned';
    return reject('4H/1H alignment');
   }
   const poi=(mtf['15m']&&mtf['15m'].xray&&mtf['15m'].xray.activeZones||[]).find(z=>{
    const zoneTime=Date.parse(z.time);
    return z.side===r.side&&z.state!=='INVALIDATED'&&z.state!=='FULLY FILLED'&&Number.isFinite(zoneTime)&&zoneTime+15*60000<=signalTime&&overlaps(r.zone,z);
   });
   if(!poi){
    r.mtfText='Rejected: no confirmed, active 15M FVG POI overlaps the 1M entry zone';
    return reject('15M POI');
   }
   // 5M confirms the directional sweep/displacement/MSS; 1M is the entry refinement.
   // Requiring the independent 5M MSS zone to overlap the 1M entry zone was over-restrictive.
   const five=(mtf['5m']&&mtf['5m'].confirmations||[]).find(z=>{
    const t=Date.parse(z.time),e=z.evidence||{};
    const confirmed=Number.isFinite(e.sweepIndex)&&Number.isFinite(e.mssIndex);
    return z.side===r.side&&confirmed&&Number.isFinite(t)&&t<=signalTime&&signalTime-t<=15*60000;
   });
   if(!five){
    r.mtfText='Rejected: no recent confirmed 5M sweep + displacement + MSS in the same direction';
    return reject('5M confirmation');
   }
   r.score=Math.min(98,r.score+8);
   r.mtfText='4H '+h4.toUpperCase()+' bias · 1H '+h1.toUpperCase()+' structure · 15M active FVG POI aligned · 5M MSS confirmed';
   r.mtfConfirmation={fourHour:h4,oneHour:h1,fifteenMinutePoi:poi.time,fiveMinuteMss:five.time};
   r.status=r.status||'1M ENTRY SETUP';
   return true;
  });
  diagnostics.mtfPassed=analysis.results.length;
  diagnostics.targetCandidates=analysis.results.length;
  analysis.diagnostics=diagnostics;
  return analysis;
 }
 function attachMtfLiquidityTargets(analysis,mtfBars){
  const periodLiquidity=typeof getConfirmedPeriodLiquidity==='function'?getConfirmedPeriodLiquidity(mtfBars&&mtfBars['1h']||[]):[];
  const diagnostics=analysis.diagnostics||{candidateSetups:analysis.results.length,mtfPassed:analysis.results.length,rejected:{},targetCandidates:analysis.results.length,rejectedNoLiquidityTarget:0,finalSetups:0};
  analysis.results.forEach(r=>{
   const risk=Math.abs(r.entry-r.stop),signalTime=Date.parse(r.time);
   r.targets=[];r.target=null;r.targetLevels=[];r.noLiquidityTarget=true;
   if(!Number.isFinite(risk)||risk<=0||!Number.isFinite(signalTime))return;
   const levels=[];
   const signalDate=new Date(signalTime),signalDay=signalDate.getUTCFullYear()+'-'+String(signalDate.getUTCMonth()+1).padStart(2,'0')+'-'+String(signalDate.getUTCDate()).padStart(2,'0'),signalWeek=new Date(Date.UTC(signalDate.getUTCFullYear(),signalDate.getUTCMonth(),signalDate.getUTCDate()-((signalDate.getUTCDay()+6)%7))).toISOString().slice(0,10);
   const priorPeriods=periodLiquidity.filter(level=>level.confirmedAt<signalTime/1000&&(level.type.startsWith('PD')?level.period<signalDay:level.period<signalWeek));
   ['PDH','PDL','PWH','PWL'].forEach(type=>{
    const level=priorPeriods.filter(x=>x.type===type).sort((a,b)=>b.period.localeCompare(a.period))[0];if(!level)return;
    const correctSide=r.side==='bullish'?level.side==='high':level.side==='low';if(!correctSide)return;
    const alreadyRaided=(mtfBars['1h']||[]).some(c=>{const t=candleEpochSeconds(c);return Number.isFinite(t)&&t>level.confirmedAt&&t<signalTime/1000&&(level.side==='high'?Number(c.high)>level.price:Number(c.low)<level.price)});
    const rr=Math.abs(level.price-r.entry)/risk;
    if(!alreadyRaided&&(r.side==='bullish'?level.price>r.entry:level.price<r.entry)&&rr>=2&&rr<=15)levels.push({price:level.price,tf:level.type,rr,confirmedAt:level.confirmedAt});
   });
   ['1m','5m','15m','1h','4h'].forEach(tf=>{
    const raw=mtfBars[tf]||[],b=raw.filter(x=>!x.isOpen&&[x.open,x.high,x.low,x.close].every(v=>num(v)!==null)&&Number.isFinite(Date.parse(x.openTime))).sort((a,b)=>Date.parse(a.openTime)-Date.parse(b.openTime));
    for(let i=2;i<b.length-3;i++){
     // A 2-bar-right pivot is usable only after its two right candles have closed.
     const confirmedAt=Date.parse(b[i+3].openTime);
     if(!Number.isFinite(confirmedAt)||confirmedAt>signalTime)continue;
     const p=r.side==='bullish'?b[i].high:b[i].low;
     const pivot=r.side==='bullish'?(p>b[i-1].high&&p>b[i-2].high&&p>=b[i+1].high&&p>=b[i+2].high):(p<b[i-1].low&&p<b[i-2].low&&p<=b[i+1].low&&p<=b[i+2].low);
     if(!pivot)continue;
     // Reject a pool already raided after the swing was formed and before the signal.
     const sweptAfterConfirmation=b.slice(i+3).some(c=>Date.parse(c.openTime)<signalTime&&(r.side==='bullish'?c.high>=p:c.low<=p));
     if(sweptAfterConfirmation)continue;
     const ahead=r.side==='bullish'?p>r.entry:p<r.entry,rr=Math.abs(p-r.entry)/risk;
     if(ahead&&rr>=2&&rr<=15)levels.push({price:p,tf,rr,confirmedAt});
    }
   });
   levels.sort((a,b)=>a.rr-b.rr||a.confirmedAt-b.confirmedAt);
   const unique=[];levels.forEach(x=>{if(!unique.some(y=>Math.abs(y.price-x.price)<=Math.max(Math.abs(r.entry)*0.00003,0.03)))unique.push(x)});
   const chosen=unique.slice(0,3);
   if(!chosen.length){
    diagnostics.rejectedNoLiquidityTarget++;
    r.targetSource='No unraided, already-confirmed opposing swing liquidity between 2R and 15R; setup rejected';
    return;
   }
   r.targets=chosen.map(x=>x.price);r.target=r.targets[0];r.noLiquidityTarget=false;
   r.targetSource='Unraided, past-confirmed opposing liquidity: '+chosen.map(x=>x.tf.toUpperCase()).join(' → ');
   r.targetLevels=chosen.map(x=>({price:x.price,timeframe:x.tf,rr:'1:'+x.rr.toFixed(1)}));
   r.rr='1:'+(Math.abs(r.target-r.entry)/risk).toFixed(1);
  });
  analysis.results=analysis.results.filter(r=>!r.noLiquidityTarget&&Array.isArray(r.targets)&&r.targets.length>0&&Number.isFinite(r.target));
  diagnostics.finalSetups=analysis.results.length;
  analysis.diagnostics=diagnostics;
  return analysis;
 }
 function getMarketXray(bars){
 const last=bars[bars.length-1],recent=bars.slice(-30),high=Math.max(...recent.map(x=>x.high)),low=Math.min(...recent.map(x=>x.low)),mid=(high+low)/2,range=high-low;
 const pivots=[];
 for(let i=2;i<bars.length-2;i++){
  const p=bars[i];
  if(p.high>bars[i-1].high&&p.high>bars[i-2].high&&p.high>=bars[i+1].high&&p.high>=bars[i+2].high)pivots.push({type:'high',price:p.high,index:i,time:p.openTime});
  if(p.low<bars[i-1].low&&p.low<bars[i-2].low&&p.low<=bars[i+1].low&&p.low<=bars[i+2].low)pivots.push({type:'low',price:p.low,index:i,time:p.openTime});
 }
 const highs=pivots.filter(p=>p.type==='high'),lows=pivots.filter(p=>p.type==='low'),sh=highs[highs.length-1],sl=lows[lows.length-1],ph=highs[highs.length-2],pl=lows[lows.length-2];
 const higherHigh=!!(sh&&ph&&sh.price>ph.price),higherLow=!!(sl&&pl&&sl.price>pl.price),lowerHigh=!!(sh&&ph&&sh.price<ph.price),lowerLow=!!(sl&&pl&&sl.price<pl.price);
 let priorTrend='Range';if(higherHigh&&higherLow)priorTrend='Bullish';else if(lowerHigh&&lowerLow)priorTrend='Bearish';
 const brokeHigh=!!(sh&&last.close>sh.price),brokeLow=!!(sl&&last.close<sl.price);
 let structure='Range / unclear',note='No completed close has broken a confirmed swing',choch='No CHOCH',chochNote='No opposing structure break confirmed',breakType='NONE',brokenLevel=null,breakSide='neutral';
 if(brokeHigh){breakSide='bullish';brokenLevel=sh.price;breakType=priorTrend==='Bearish'?'BULLISH CHOCH':'BULLISH BOS';structure=priorTrend==='Bearish'?'Bullish CHOCH':'Bullish BOS';note='Completed candle closed above confirmed swing high '+fmt(sh.price)+'.';if(priorTrend==='Bearish'){choch='Bullish CHOCH';chochNote='Bearish swing sequence invalidated by a completed close above its latest confirmed swing high.'}}
 else if(brokeLow){breakSide='bearish';brokenLevel=sl.price;breakType=priorTrend==='Bullish'?'BEARISH CHOCH':'BEARISH BOS';structure=priorTrend==='Bullish'?'Bearish CHOCH':'Bearish BOS';note='Completed candle closed below confirmed swing low '+fmt(sl.price)+'.';if(priorTrend==='Bullish'){choch='Bearish CHOCH';chochNote='Bullish swing sequence invalidated by a completed close below its latest confirmed swing low.'}}
 else if(priorTrend!=='Range'){structure=priorTrend+' structure';note=priorTrend+' swing sequence: '+(priorTrend==='Bullish'?'higher highs and higher lows':'lower highs and lower lows')+'. No new break on the latest close.';breakType='STRUCTURE HOLD'}
 const tolerance=Math.max(Math.abs(last.close)*0.00035,range*0.008);
 const makeClusters=(items,side)=>{
  const sorted=items.slice().sort((a,b)=>a.price-b.price),groups=[];
  sorted.forEach(p=>{let g=groups.find(x=>Math.abs(p.price-avg(x.map(y=>y.price)))<=tolerance);if(!g){g=[];groups.push(g)}g.push(p)});
  return groups.filter(g=>g.length>=2).map(g=>({side,price:avg(g.map(p=>p.price)),low:Math.min(...g.map(p=>p.price)),high:Math.max(...g.map(p=>p.price)),count:g.length,lastIndex:Math.max(...g.map(p=>p.index)),swept:side==='BSL'?last.high>Math.max(...g.map(p=>p.price))&&last.close<Math.max(...g.map(p=>p.price)):last.low<Math.min(...g.map(p=>p.price))&&last.close>Math.min(...g.map(p=>p.price))})).sort((a,b)=>a.price-b.price);
 };
 const bslPools=makeClusters(highs,'BSL'),sslPools=makeClusters(lows,'SSL');
 const nearest=(arr)=>arr.slice().sort((a,b)=>Math.abs(a.price-last.close)-Math.abs(b.price-last.close))[0]||null;
 const bslPool=nearest(bslPools),sslPool=nearest(sslPools),bsl=bslPool?bslPool.price:null,ssl=sslPool?sslPool.price:null;
 const confirmedRange=sh&&sl?{high:sh.price,low:sl.price,from:sl.index<sh.index?'swing low → swing high':'swing high → swing low'}:null;
 const dr=confirmedRange&&confirmedRange.high>confirmedRange.low?confirmedRange:null,drMid=dr?(dr.high+dr.low)/2:null;
 // Classify candle-derived swing pools relative to the latest confirmed dealing range.
 // These are liquidity estimates, not broker order-book or resting-order data.
 const classifyPool=p=>!dr?'UNCLASSIFIED':(p.price>=dr.high-toleranceForRange(dr)||p.price<=dr.low+toleranceForRange(dr))?'EXTERNAL':'INTERNAL';
 function toleranceForRange(range){return Math.max(Math.abs(range.high-range.low)*0.02,Math.abs(last.close)*0.00001)}
 const classifiedPools=[...bslPools.map(p=>({...p,classification:classifyPool(p)})),...sslPools.map(p=>({...p,classification:classifyPool(p)}))];
 // An unswept internal swing nearest the current price is only an inducement candidate;
 // the model does not claim intent or confirm inducement without a later liquidity raid.
 const inducementCandidates=pivots.filter(p=>dr&&p.index<bars.length-2&&p.index>=Math.max(0,bars.length-30)&&
  p.price>dr.low&&p.price<dr.high&&
  (p.side==='high'?last.close<p.price:last.close>p.price)&&
  !bars.slice(p.index+3).some(c=>p.side==='high'?c.high>p.price:c.low<p.price))
  .sort((a,b)=>Math.abs(a.price-last.close)-Math.abs(b.price-last.close));
 const inducementCandidate=inducementCandidates[0]||null;
 const pos=dr?Math.max(0,Math.min(100,(last.close-dr.low)/(dr.high-dr.low)*100)):null;
 const zone=pos===null?'Range not established':pos>50?'Premium':pos<50?'Discount':'Equilibrium';
 const dateKey=d=>d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0'),lastDate=new Date(last.openTime),todayKey=dateKey(lastDate);
 const dayGroups=new Map(),weekGroups=new Map();
 bars.forEach(c=>{const d=new Date(c.openTime);if(!Number.isFinite(d.getTime()))return;const dk=dateKey(d),weekStart=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-((d.getUTCDay()+6)%7))),wk=weekStart.toISOString().slice(0,10);if(!dayGroups.has(dk))dayGroups.set(dk,{date:dk,high:-Infinity,low:Infinity});let dg=dayGroups.get(dk);dg.high=Math.max(dg.high,c.high);dg.low=Math.min(dg.low,c.low);if(!weekGroups.has(wk))weekGroups.set(wk,{date:wk,high:-Infinity,low:Infinity});let wg=weekGroups.get(wk);wg.high=Math.max(wg.high,c.high);wg.low=Math.min(wg.low,c.low)});
 const priorDays=Array.from(dayGroups.values()).filter(x=>x.date!==todayKey).sort((a,b)=>a.date.localeCompare(b.date)),pday=priorDays[priorDays.length-1]||null;
 const currentWeekStart=new Date(Date.UTC(lastDate.getUTCFullYear(),lastDate.getUTCMonth(),lastDate.getUTCDate()-((lastDate.getUTCDay()+6)%7))).toISOString().slice(0,10);
 const priorWeeks=Array.from(weekGroups.values()).filter(x=>x.date<currentWeekStart).sort((a,b)=>a.date.localeCompare(b.date)),pweek=priorWeeks[priorWeeks.length-1]||null;
 const zones=[];
 for(let i=Math.max(2,bars.length-80);i<bars.length;i++){
  const a=bars[i-2],c=bars[i];let side=null,z=null;
  if(c.low>a.high){side='bullish';z=[a.high,c.low]}
  else if(c.high<a.low){side='bearish';z=[c.high,a.low]}
  if(!z||z[1]<=z[0])continue;
  const after=bars.slice(i+1),farClose=side==='bullish'?after.some(x=>x.close<z[0]):after.some(x=>x.close>z[1]);
  const touched=after.some(x=>x.low<=z[1]&&x.high>=z[0]),filled=side==='bullish'?after.some(x=>x.low<=z[0]):after.some(x=>x.high>=z[1]),ce=after.some(x=>side==='bullish'?x.low<=(z[0]+z[1])/2:x.high>=(z[0]+z[1])/2);
  zones.push({side,low:z[0],high:z[1],mid:(z[0]+z[1])/2,index:i,time:c.openTime,state:farClose?'INVALIDATED':filled?'FULLY FILLED':ce?'CE REACHED':touched?'TOUCHED':'FRESH'});
 }
 const activeZones=zones.filter(z=>z.state!=='INVALIDATED'&&z.state!=='FULLY FILLED').slice(-8);
 const dt=new Date(last.openTime),hour=dt.getUTCHours();let session='Between sessions';if(hour<7)session='Asia (UTC proxy)';else if(hour<12)session='London (UTC proxy)';else if(hour<16)session='London + New York (UTC proxy)';else if(hour<21)session='New York (UTC proxy)';else session='Late New York (UTC proxy)';
 const windowBars=bars.slice(-21),path=windowBars.slice(1).reduce((sum,x,i)=>sum+Math.abs(x.close-windowBars[i].close),0),eff=path?Math.abs(windowBars[windowBars.length-1].close-windowBars[0].close)/path:0,strength=eff<.2?'Weak':eff<.45?'Moderate':'Strong',trendPct=Math.round(eff*100);
 const prior20=bars.slice(-21,-1),priorHigh=Math.max(...prior20.map(x=>x.high)),priorLow=Math.min(...prior20.map(x=>x.low)),sweptHigh=last.high>priorHigh&&last.close<priorHigh,sweptLow=last.low<priorLow&&last.close>priorLow,acceptedAbove=last.close>priorHigh,acceptedBelow=last.close<priorLow;
 let liquidityEvent='No recent range event';if(sweptHigh)liquidityEvent='Buy-side sweep and reclaim';else if(sweptLow)liquidityEvent='Sell-side sweep and reclaim';else if(acceptedAbove)liquidityEvent='Close accepted above prior range';else if(acceptedBelow)liquidityEvent='Close accepted below prior range';
 return {high,low,mid,pos,zone,structure,note,session,time:dt.toISOString(),choch,chochNote,strength,trendPct,bsl,ssl,bslPools,sslPools,classifiedPools,inducementCandidate:inducementCandidate?{side:inducementCandidate.side,price:inducementCandidate.price,time:inducementCandidate.time||bars[inducementCandidate.index].openTime,index:inducementCandidate.index}:null,bslPoolCount:bslPool?bslPool.count:0,sslPoolCount:sslPool?sslPool.count:0,pdh:pday?pday.high:null,pdl:pday?pday.low:null,pwh:pweek?pweek.high:null,pwl:pweek?pweek.low:null,dealingRange:dr,dealingMid:drMid,activeZones,liquidityEvent,sweptHigh,sweptLow,acceptedAbove,acceptedBelow,breakType,brokenLevel,breakSide,priorTrend,higherHigh,higherLow,lowerHigh,lowerLow,confirmedSwingHigh:sh?sh.price:null,confirmedSwingLow:sl?sl.price:null};
}
function addXrayEvent(title,detail,kind='info'){
 const now=Date.now(),item={title,detail,kind,time:new Date(now).toLocaleTimeString()};
 state.flowEvents.unshift(item);state.flowEvents=state.flowEvents.slice(0,8);
 const tape=$('xrayEventTape');if(!tape)return;tape.innerHTML='';
 state.flowEvents.forEach(ev=>{const row=document.createElement('div');row.className='xray-event '+ev.kind;const dot=document.createElement('span');dot.className='event-dot';const body=document.createElement('div'),titleEl=document.createElement('b'),detailEl=document.createElement('small'),time=document.createElement('time');titleEl.textContent=ev.title;detailEl.textContent=ev.detail;time.textContent=ev.time;body.append(titleEl,detailEl);row.append(dot,body,time);tape.appendChild(row)});
}
function updateLiveXray(price){
 const x=state.xray;if(!x||!Number.isFinite(price))return;
 const set=(id,value)=>{const el=$(id);if(el&&el.textContent!==String(value))el.textContent=value};
 set('xrayLivePrice',fmt(price));
 const prev=state.lastLivePrice,delta=prev===null?0:price-prev;
 set('xrayLiveMove',prev===null?'Live quote received':(delta>0?'+':delta<0?'−':'')+Math.abs(delta).toFixed(2)+' since last tick');
 const pct=x.high!==x.low?Math.max(0,Math.min(100,(price-x.low)/(x.high-x.low)*100)):50;
 set('xrayLivePosition',pct.toFixed(1)+'%');set('xrayLiveZone',pct>55?'Premium side':pct<45?'Discount side':'Equilibrium area');
 const direction=prev===null?'FLAT':delta>0?'UPTICK':delta<0?'DOWNTICK':'UNCHANGED';state.lastTickDirection=direction;set('xrayLiveBias',direction);set('xrayLiveBiasNote','Live tick direction · not a trade signal');
 const levels=[{name:'Range high',value:x.high},{name:'Equilibrium',value:x.mid},{name:'Range low',value:x.low}].sort((a,b)=>Math.abs(a.value-price)-Math.abs(b.value-price));
 set('xrayLiveLevel',fmt(levels[0].value));set('xrayLiveLevelNote',levels[0].name+' · '+Math.abs(levels[0].value-price).toFixed(2)+' away');
 const track=$('rangeMarker'),markerLeft=pct+'%';if(track&&track.style.left!==markerLeft)track.style.left=markerLeft;
 const now=Date.now();if(prev!==null&&now-state.lastFlowAt>5000&&Math.abs(delta)>0){
  addXrayEvent('LIVE PRICE '+direction, 'Price '+fmt(price)+' · '+(delta>0?'+':'−')+Math.abs(delta).toFixed(2)+' from previous tick','tick');state.lastFlowAt=now;
 }
 if(prev!==null){
  if((prev<x.mid&&price>=x.mid)||(prev>x.mid&&price<=x.mid))addXrayEvent('EQUILIBRIUM CROSSED','Live price crossed the 30-candle dealing-range midpoint at '+fmt(x.mid),'level');
  if((prev<x.high&&price>=x.high)||(prev>x.high&&price<=x.high))addXrayEvent('RANGE HIGH TEST','Price reached the current 30-candle range high '+fmt(x.high),'warning');
  if((prev>x.low&&price<=x.low)||(prev<x.low&&price>=x.low))addXrayEvent('RANGE LOW TEST','Price reached the current 30-candle range low '+fmt(x.low),'warning');
 }
 state.lastLivePrice=price;
}
function updateTickPressurePanels(){
 const direction=state.lastTickDirection||'WAITING';
 ['xrayBullItems','xrayBearItems'].forEach(id=>{
  const list=$(id);if(!list)return;
  const row=Array.from(list.querySelectorAll('.xray-direction-item')).find(el=>{
   const label=el.querySelector('small');return label&&label.textContent==='Tick pressure';
  });
  if(!row)return;
  const value=row.querySelector('b');
  const detail=row.querySelector('span');
  if(value)value.textContent=direction;
  if(detail)detail.textContent='Latest tick-to-tick movement only; not a confirmed trend or trade signal';
 });
}
function renderXraySides(bars,mtf,results,x){
 const renderSide=(side)=>{
  const bullish=side==='bullish',prefix=bullish?'xrayBull':'xrayBear',list=$(prefix+'Items'),status=$(prefix+'Status'),count=$(prefix+'Count');
  if(!list)return;
  const matches=(results||[]).filter(r=>r.side===side);
  const structureMatch=x.structure.toLowerCase().startsWith(bullish?'bullish':'bearish');
  const alignedMtf=['5m','15m','1h','4h'].filter(tf=>mtf&&mtf[tf]&&String(mtf[tf].structure||'').toLowerCase().startsWith(bullish?'bullish':'bearish'));
  const evidence=[];
  evidence.push({title:'Market structure',value:structureMatch?x.structure:'No confirmed '+(bullish?'bullish':'bearish')+' break',detail:x.note});
  evidence.push({title:'Tick pressure',value:state.lastTickDirection||(bullish?'Monitoring upside ticks':'Monitoring downside ticks'),detail:'Short-term tick movement only; not a confirmed trend'});
  if(bullish&&x.ssl!==null)evidence.push({title:'Sell-side liquidity',value:fmt(x.ssl),detail:'Potential SSL pool inferred from swing lows'});
  if(!bullish&&x.bsl!==null)evidence.push({title:'Buy-side liquidity',value:fmt(x.bsl),detail:'Potential BSL pool inferred from swing highs'});
  if(alignedMtf.length)evidence.push({title:'MTF alignment',value:alignedMtf.map(t=>t.toUpperCase()).join(' · '),detail:'Timeframes with matching candle-derived structure'});
  matches.forEach(r=>evidence.push({title:r.type,value:'Entry '+fmt(r.entry)+' · SL '+fmt(r.stop),detail:'Target '+fmt(r.target)+' · '+r.rr+' R:R · '+r.status}));
  count.textContent=String(matches.length);
  status.textContent=(structureMatch?'STRUCTURE ALIGNED':'NO CONFIRMED STRUCTURE')+' · '+alignedMtf.length+'/4 MTF';
  list.innerHTML='';
  if(!evidence.length){list.innerHTML='<div class="xray-direction-empty">No confirmed evidence yet.</div>';return}
  evidence.forEach(item=>{const row=document.createElement('div');row.className='xray-direction-item';const title=document.createElement('small'),value=document.createElement('b'),detail=document.createElement('span');title.textContent=item.title;value.textContent=item.value;detail.textContent=item.detail;row.append(title,value,detail);list.appendChild(row)});
 };
 renderSide('bullish');renderSide('bearish');
}
function renderXray(bars,mtf,results,timeframe='15m'){
 const x=getMarketXray(bars);state.xray=x;renderXraySides(bars,mtf,results,x);state.lastLivePrice=null;$('xrayTf').textContent=timeframe.toUpperCase()+' CONTEXT';$('xrayStructure').textContent=x.structure;$('xrayStructureNote').textContent=x.note;$('xrayRange').textContent=x.dealingRange?fmt(x.dealingRange.low)+' – '+fmt(x.dealingRange.high):'Not established';$('xrayRangeNote').textContent=x.dealingRange?'Confirmed swing pair · EQ '+fmt(x.dealingMid):'No valid confirmed swing pair in loaded candles';$('xrayZone').textContent=x.zone;$('xrayZoneNote').textContent=x.pos===null?'Premium / discount unavailable without a dealing range':'Price position '+x.pos.toFixed(0)+'% of confirmed range';$('xraySession').textContent=x.session;$('xraySessionNote').textContent='Candle UTC '+x.time.slice(11,16);$('rangeMarker').style.left=(x.pos===null?50:x.pos)+'%';
 const set=(id,value)=>{const el=$(id);if(el)el.textContent=value};set('xrayChoch',x.choch);set('xrayChochNote',x.chochNote);set('xrayTrend',x.strength+' · '+x.trendPct+'/100');set('xrayTrendNote','20-candle directional efficiency (not win probability)');set('xrayBsl',x.bsl===null?'No clear pool':fmt(x.bsl));set('xrayBslNote',x.bsl===null?'No equal-high cluster confirmed':'Potential BSL · '+x.bslPoolCount+' confirmed swing highs');set('xraySsl',x.ssl===null?'No clear pool':fmt(x.ssl));set('xraySslNote',x.ssl===null?'No equal-low cluster confirmed':'Potential SSL · '+x.sslPoolCount+' confirmed swing lows');
 set('xrayPdhPdl',x.pdh===null||x.pdl===null?'Unavailable':fmt(x.pdh)+' / '+fmt(x.pdl));set('xrayPdhPdlNote',x.pdh===null?'Prior UTC day not present in loaded candles':'PDH / PDL · previous UTC day');
 set('xrayPwhPwl',x.pwh===null||x.pwl===null?'Unavailable':fmt(x.pwh)+' / '+fmt(x.pwl));set('xrayPwhPwlNote',x.pwh===null?'Prior UTC week not present in loaded candles':'PWH / PWL · previous UTC week');set('xrayInducement',x.inducementCandidate?x.inducementCandidate.side.toUpperCase()+' · '+fmt(x.inducementCandidate.price):'No candidate');set('xrayInducementNote',x.inducementCandidate?'Potential internal swing liquidity · not confirmed inducement':'No unswept internal swing candidate in recent window');
 set('xrayDealingRange',x.dealingRange?fmt(x.dealingRange.low)+' – '+fmt(x.dealingRange.high):'Not established');set('xrayDealingRangeNote',x.dealingRange?'Confirmed swing pair · EQ '+fmt(x.dealingMid)+' · '+x.zone:'No valid confirmed swing pair');
 set('xrayFvgCount',String(x.activeZones.length));set('xrayFvgNote',x.activeZones.filter(z=>z.state==='FRESH').length+' fresh · '+x.activeZones.filter(z=>z.state==='TOUCHED'||z.state==='CE REACHED').length+' revisited');
 const poolList=$('xrayPoolList');if(poolList){poolList.innerHTML='';const pools=[...x.bslPools,...x.sslPools].sort((a,b)=>Math.abs(a.price-bars[bars.length-1].close)-Math.abs(b.price-bars[bars.length-1].close)).slice(0,8);if(!pools.length)poolList.innerHTML='<div class="xray-direction-empty">No EQH / EQL cluster with at least two confirmed pivots.</div>';pools.forEach(p=>{const el=document.createElement('div');el.className='xray-pool-item';const label=document.createElement('small'),price=document.createElement('b'),stateEl=document.createElement('small'),detail=document.createElement('span');label.textContent=p.side+' · '+p.count+' PIVOTS · '+(p.classification||'UNCLASSIFIED');price.textContent=fmt(p.price);stateEl.className='pool-state';stateEl.textContent=p.swept?'RAIDED / RECLAIM CHECK':'POTENTIAL POOL';detail.textContent='Band '+fmt(p.low)+' – '+fmt(p.high)+' · candle-derived; not order-book data';el.append(label,price,stateEl,detail);poolList.appendChild(el)});if(x.inducementCandidate){const el=document.createElement('div');el.className='xray-pool-item';const label=document.createElement('small'),price=document.createElement('b'),stateEl=document.createElement('small'),detail=document.createElement('span');label.textContent='POTENTIAL INDUCEMENT · INTERNAL '+x.inducementCandidate.side.toUpperCase();price.textContent=fmt(x.inducementCandidate.price);stateEl.className='pool-state';stateEl.textContent='UNSWEPT CANDIDATE';detail.textContent='Recent internal swing liquidity only · requires later confirmation';el.append(label,price,stateEl,detail);poolList.appendChild(el)}}
 const fvgList=$('xrayFvgList');if(fvgList){fvgList.innerHTML='';if(!x.activeZones.length)fvgList.innerHTML='<div class="xray-direction-empty">No active FVG arrays in the loaded candle window.</div>';x.activeZones.slice().reverse().forEach(z=>{const el=document.createElement('div');el.className='xray-pool-item';const label=document.createElement('small'),price=document.createElement('b'),stateEl=document.createElement('small'),detail=document.createElement('span');label.textContent=z.side.toUpperCase()+' FVG';price.textContent=fmt(z.low)+' – '+fmt(z.high);stateEl.className='pool-state';stateEl.textContent=z.state;detail.textContent='CE '+fmt(z.mid)+' · created '+new Date(z.time).toLocaleString();el.append(label,price,stateEl,detail);fvgList.appendChild(el)})}

 const grid=$('xrayMtfGrid');if(grid){grid.innerHTML='';['5m','15m','1h','4h'].forEach(tf=>{const m=mtf&&mtf[tf]?mtf[tf]:null,d=document.createElement('div');d.className='xray-mtf-cell';const label=document.createElement('small');label.textContent=tf.toUpperCase();const value=document.createElement('b');value.textContent=m?m.structure:'Unavailable';const sub=document.createElement('span');sub.textContent=m&&m.bars?m.bars+' candles':'No provider data';d.append(label,value,sub);grid.appendChild(d)})}
 const structureKey=[state.market,state.tf,x.structure,x.brokenLevel].join('|');if(state.lastStructureKey!==structureKey){addXrayEvent(x.breakType==='NONE'?'STRUCTURE CONTEXT':x.breakType,x.note+' · '+x.zone+' · '+x.session,x.breakType.includes('CHOCH')?'warning':'structure');state.lastStructureKey=structureKey;}set('xrayBreakType',x.breakType);set('xrayBreakLevel',x.brokenLevel===null?'—':fmt(x.brokenLevel));set('xrayBreakNote',x.priorTrend+' prior swing sequence · close-confirmed only');$('xrayFoot').textContent='Liquidity event: '+x.liquidityEvent+'. Sweep requires a wick beyond the prior 20-candle range and a completed close back inside; a close beyond the range is labelled acceptance, not a sweep. Pools and structure are candle-derived estimates, not broker order-book data. Sessions use approximate UTC windows. Internal/external pool labels are relative to the latest confirmed swing range. Potential inducement is only an unswept internal swing candidate, not a confirmed ICT inducement.';
}
function resetChartForMarket(){
 // Invalidate pending frames and annotations before switching market/timeframe.
 if(state.overlayFrame!==null){cancelAnimationFrame(state.overlayFrame);state.overlayFrame=null}
 if(state.liveFrame!==null){cancelAnimationFrame(state.liveFrame);state.liveFrame=null}
 if(state.tickUiFrame!==null){cancelAnimationFrame(state.tickUiFrame);state.tickUiFrame=null}
 if(state.overlayTimer!==null){clearTimeout(state.overlayTimer);state.overlayTimer=null}
 state.chartReadyForTicks=false;state.pendingTickUi=null;
 state.chartZones=[];state.overlayNodes.clear();state.pendingLiveCandle=null;state.liveCandle=null;
 state.chartHasData=false;state.chartLastTime=null;state.chartData=[];updateChartDataRange();state.historyLoading=false;state.historyReachedStart=false;state.historyRequestKey=null;
 if(state.overlay)state.overlay.replaceChildren();
 if(!state.chart||!state.candleSeries)return;
 try{state.candleSeries.setData([])}catch(e){}
 state.lines.forEach(line=>{try{state.candleSeries.removePriceLine(line)}catch(e){}});
 state.lines=[];state.lineMap.clear();
 if(state.lastPriceLine){try{state.lastPriceLine.applyOptions({price:0})}catch(e){}}
 const title=$('chartTitle');if(title)title.textContent=state.market+' · '+state.tf.toUpperCase()+(state.tf==='1m'?' EXECUTION':' CHART');
 const status=$('chartStatus');if(status)status.textContent='LOADING '+state.market+' · '+state.tf.toUpperCase();
}
function ensureChartLibrary(){
 if(window.LightweightCharts)return Promise.resolve(true);
 if(state.chartLibraryPromise)return state.chartLibraryPromise;
 state.chartLibraryPromise=new Promise((resolve,reject)=>{
  const urls=['https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.2/dist/lightweight-charts.standalone.production.js','https://unpkg.com/lightweight-charts@4.2.2/dist/lightweight-charts.standalone.production.js'];
  const load=index=>{
   if(window.LightweightCharts){resolve(true);return}
   if(index>=urls.length){reject(Error('Chart library could not be loaded from either CDN.'));return}
   const script=document.createElement('script');script.src=urls[index];script.async=true;
   let settled=false;
   const fallback=()=>{
    if(settled)return;settled=true;clearTimeout(timeout);
    script.onload=null;script.onerror=null;script.remove();load(index+1);
   };
   const timeout=setTimeout(fallback,8000);
   script.onload=()=>{
    if(settled)return;settled=true;clearTimeout(timeout);
    if(window.LightweightCharts)resolve(true);else{script.remove();load(index+1)}
   };
   script.onerror=fallback;
   document.head.appendChild(script);
  };
  load(0);
 }).catch(error=>{state.chartLibraryPromise=null;throw error});
 return state.chartLibraryPromise;
}
function redrawChartOverlays(){
 if(!state.overlay||!state.candleSeries||!state.chart)return;
 refreshLiveCandleMarker();
 const timeScale=state.chart.timeScale(),chartWidth=state.overlay.clientWidth,visible=new Set();
 state.chartZones.forEach((item,i)=>{
  const key=[item.kind,item.side,item.time,item.label,(item.zone||[]).join(':')].join('|');
  const top=state.candleSeries.priceToCoordinate(Math.max(...item.zone)),bottom=state.candleSeries.priceToCoordinate(Math.min(...item.zone));
  const timeX=Number.isFinite(item.time)?timeScale.timeToCoordinate(item.time):null;
  if(top===null||bottom===null||timeX===null||!Number.isFinite(top)||!Number.isFinite(bottom)||!Number.isFinite(timeX)||timeX>=chartWidth-56)return;
  const left=Math.max(0,timeX),width=Math.max(0,chartWidth-left-56);
  if(width<2)return;
  visible.add(key);
  let band=state.overlayNodes.get(key);
  if(!band){
   band=document.createElement('div');band.className='chart-zone '+item.side+(item.kind==='fvg'?' chart-fvg-zone':'');
   const label=document.createElement('span');band.appendChild(label);
   state.overlay.appendChild(band);state.overlayNodes.set(key,band);
  }
  const label=band.firstElementChild;
  if(label.textContent!==item.label)label.textContent=item.label;
  const styles={display:'',left:left+'px',right:'auto',width:width+'px',top:Math.min(top,bottom)+'px',height:Math.max(3,Math.abs(bottom-top))+'px',opacity:String(item.kind==='fvg'?.32:Math.max(.48,.82-i*.04))};
  for(const [name,value] of Object.entries(styles)){if(band.style[name]!==value)band.style[name]=value}
 });
 for(const [key,node] of state.overlayNodes){if(!visible.has(key)&&node.style.display!=='none')node.style.display='none'}
}
function scheduleChartOverlayRedraw(){
 // Keep overlays on the same animation-frame cadence as chart interactions so
 // zones remain anchored to their originating candle while panning and zooming.
 if(state.overlayFrame!==null)return;
 state.overlayFrame=requestAnimationFrame(()=>{
  state.overlayFrame=null;
  redrawChartOverlays();
 });
}
function initChart(){
 if(state.chart||!window.LightweightCharts)return;
 const el=$('marketChart');if(!el)return;
 el.replaceChildren();
 state.chart=LightweightCharts.createChart(el,{width:el.clientWidth,height:el.clientHeight,layout:{background:{type:'solid',color:'rgba(0,0,0,0)'},textColor:'#e7d5aa'},grid:{vertLines:{color:'rgba(220,177,91,0.13)'},horzLines:{color:'rgba(220,177,91,0.16)'}},rightPriceScale:{autoScale:true,borderColor:'#25364b'},timeScale:{borderColor:'#25364b',timeVisible:true,secondsVisible:true,rightOffset:8,barSpacing:8,minBarSpacing:0.5},localization:{timeFormatter:time=>{const seconds=typeof time==='number'?time:Math.floor(Date.UTC(time.year,time.month-1,time.day)/1000);return istTime(seconds)+' IST'}},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{mouseWheel:true,pinch:true,axisPressedMouseMove:{time:false,price:true},axisDoubleClickReset:{time:false,price:true}},kineticScroll:{touch:true,mouse:true},crosshair:{mode:LightweightCharts.CrosshairMode.Normal}});
 state.candleSeries=state.chart.addSeries(LightweightCharts.CandlestickSeries,{upColor:'#36d39a',downColor:'#f07878',borderUpColor:'#36d39a',borderDownColor:'#f07878',wickUpColor:'#36d39a',wickDownColor:'#f07878',borderVisible:false});state.lastPriceLine=state.candleSeries.createPriceLine({price:0,title:'LIVE',color:'#d8b66c',lineWidth:1,lineStyle:LightweightCharts.LineStyle.Dashed,axisLabelVisible:true});state.overlay=document.createElement('div');state.overlay.className='chart-overlay';el.appendChild(state.overlay);
 // Touch/mouse price-axis zoom fallback for Lightweight Charts 4.2.
  // The library's axis drag is mouse-oriented; this keeps the same gesture usable on phones.
  const priceScale=()=>state.candleSeries&&state.candleSeries.priceScale();
  let axisDrag=null,lastAxisTap=0;
  const axisX=event=>{const scale=priceScale(),axisWidth=scale&&typeof scale.width==='function'?scale.width():0;return event.clientX-el.getBoundingClientRect().left>=el.clientWidth-Math.max(48,axisWidth||64)};
  const getPriceRange=()=>{const scale=priceScale();return scale&&typeof scale.getVisibleRange==='function'?scale.getVisibleRange():null};
  const setPriceRange=range=>{const scale=priceScale();if(!scale||typeof scale.setVisibleRange!=='function'||!range)return;scale.setAutoScale(false);scale.setVisibleRange(range);scheduleChartOverlayRedraw()};
  const setAxisZoom=margin=>{
   const range=getPriceRange();if(!range)return;
   const center=(range.from+range.to)/2,span=range.to-range.from;
   const target=Math.max(span*.08,Math.min(span*8,span*(Math.max(.01,Math.min(.48,margin))/.12)));
   state.axisMargin=margin;setPriceRange({from:center-target/2,to:center+target/2});
  };
   const zoomTime=factor=>{const ts=state.chart&&state.chart.timeScale(),range=ts&&ts.getVisibleLogicalRange();if(!ts||!range)return;const center=(range.from+range.to)/2,span=Math.max(8,(range.to-range.from)*factor);ts.setVisibleLogicalRange({from:Math.max(-10,center-span/2),to:Math.min((state.chartData.length||center+span/2)+12,center+span/2)});};
   const zoomPrice=factor=>setAxisZoom((state.axisMargin??.12)*factor);
   [['chartZoomIn',()=>zoomTime(.75)],['chartZoomOut',()=>zoomTime(1.33)],['chartPriceZoomIn',()=>zoomPrice(.78)],['chartPriceZoomOut',()=>zoomPrice(1.28)],['chartFit',()=>{state.chart.timeScale().fitContent();if(priceScale())priceScale().setAutoScale(true);state.axisMargin=.12}],['chartGoLive',()=>state.chart.timeScale().scrollToRealTime()]].forEach(([id,fn])=>{const button=$(id);if(button)button.addEventListener('click',fn)});
  let plotDrag=null;
  el.addEventListener('pointerdown',event=>{
   if(event.button!==0)return;
   if(axisX(event)){
    axisDrag={id:event.pointerId,y:event.clientY,range:getPriceRange()};
   }else{
    const timeRange=state.chart.timeScale().getVisibleLogicalRange(),priceRange=getPriceRange();
    if(!timeRange||!priceRange)return;
    plotDrag={id:event.pointerId,x:event.clientX,y:event.clientY,timeRange:{from:timeRange.from,to:timeRange.to},priceRange:{from:priceRange.from,to:priceRange.to}};
   }
   try{el.setPointerCapture(event.pointerId)}catch(e){}
   event.preventDefault();event.stopPropagation();
  },true);
  el.addEventListener('pointermove',event=>{
   if(axisDrag&&axisDrag.id===event.pointerId){
    if(axisDrag.range){
     // Dragging the right-hand PRICE scale changes candle height, not chart position.
     // Upward drag tightens the visible price range (taller candles); downward drag widens it.
     const dy=event.clientY-axisDrag.y;
     const center=(axisDrag.range.from+axisDrag.range.to)/2;
     const originalSpan=axisDrag.range.to-axisDrag.range.from;
     const factor=Math.max(.08,Math.min(12,Math.exp(dy*.012)));
     const span=originalSpan*factor;
     setPriceRange({from:center-span/2,to:center+span/2});
    }
    event.preventDefault();event.stopPropagation();return;
   }
   if(!plotDrag||plotDrag.id!==event.pointerId)return;
   const dx=event.clientX-plotDrag.x,dy=event.clientY-plotDrag.y;
   const ts=state.chart.timeScale(),barSpacing=Math.max(.5,ts.options().barSpacing||8);
   const shift=-dx/barSpacing;
   ts.setVisibleLogicalRange({from:plotDrag.timeRange.from+shift,to:plotDrag.timeRange.to+shift});
   const span=plotDrag.priceRange.to-plotDrag.priceRange.from,priceShift=dy*span/Math.max(1,el.clientHeight);
   setPriceRange({from:plotDrag.priceRange.from+priceShift,to:plotDrag.priceRange.to+priceShift});
   event.preventDefault();event.stopPropagation();
  },true);
  const endAxisDrag=event=>{
   if(axisDrag&&(!event||axisDrag.id===event.pointerId))axisDrag=null;
   if(plotDrag&&(!event||plotDrag.id===event.pointerId))plotDrag=null;
  };
  el.addEventListener('pointerup',event=>{
   if(axisDrag&&axisDrag.id===event.pointerId){endAxisDrag(event);const now=Date.now();if(now-lastAxisTap<360&&axisX(event)){const scale=priceScale();if(scale)scale.setAutoScale(true)}lastAxisTap=now}
   else if(plotDrag&&plotDrag.id===event.pointerId)endAxisDrag(event);
  },true);
  el.addEventListener('pointercancel',endAxisDrag,true);
  el.addEventListener('dblclick',event=>{if(axisX(event)){state.axisMargin=.12;setAxisZoom(.12);event.preventDefault();event.stopPropagation()}},true);
  let resizeFrame=null,lastWidth=0,lastHeight=0;new ResizeObserver(()=>{if(resizeFrame!==null)return;resizeFrame=requestAnimationFrame(()=>{resizeFrame=null;const width=Math.round(el.clientWidth),height=Math.round(el.clientHeight);if(!state.chart||width<1||height<1)return;if(width!==lastWidth||height!==lastHeight){lastWidth=width;lastHeight=height;state.chart.applyOptions({width,height})}scheduleChartOverlayRedraw()})}).observe(el);state.chart.timeScale().subscribeVisibleLogicalRangeChange(range=>{scheduleChartOverlayRedraw();if(range&&range.from<35)loadOlderCandles();});['wheel','pointerup','touchend'].forEach(type=>el.addEventListener(type,scheduleChartOverlayRedraw,{passive:true}));
}
function updateChartAnalysisSummary(best){
 const title=$('chartAnalysisTitle'),stateEl=$('chartAnalysisState'),summary=$('chartAnalysisSummary');
 if(!title||!stateEl||!summary)return;
 if(!best){title.textContent='No qualifying ICT setup right now';stateEl.textContent='WAITING';summary.textContent='No trade plan is displayed because the full confirmation sequence is not present. The chart can still show confirmed FVGs, liquidity pools and structure levels. Wait for a liquidity raid → displacement → MSS/BOS → valid order-block retracement with multi-timeframe alignment.';return;}
 title.textContent=(best.side==='bullish'?'BUY':'SELL')+' SETUP CONFIRMED · '+best.type;
 stateEl.textContent=best.status||'CONFIRMED';
 const zone=Array.isArray(best.zone)?'OB zone '+fmt(best.zone[0])+' – '+fmt(best.zone[1])+' · ':'';
 const targets=(best.targets||[best.target]).filter(Number.isFinite).map((v,i)=>'TP'+(i+1)+' '+fmt(v)).join(' · ');
 summary.textContent=zone+'Entry '+fmt(best.entry)+' · Stop Loss '+fmt(best.stop)+' · '+targets+' · Risk/Reward '+best.rr+'. '+best.reason+' Target basis: '+(best.targetSource||'confirmed opposing liquidity')+'. '+(best.mtfText?'MTF confirmation: '+best.mtfText+'.':'');
}
// Historical paging is deliberately isolated from the live quote/ICT scan.
const HISTORY_SYMBOLS={XAUUSD:'XAUUSD',NAS100:'NQ',US30:'DJ',USDJPY:'USDJPY',EURUSD:'EURUSD',BTCUSD:'BTCUSD'};
function normalizeHistoryBar(raw){
 if(!raw||typeof raw!=='object')return null;
 const rawTime=raw.time??raw.ts??raw.timestamp??raw.openTime;
 const time=typeof rawTime==='number'?Math.floor(rawTime>1e12?rawTime/1000:rawTime):candleEpochSeconds({time:rawTime});
 const open=Number(raw.open??raw.o),high=Number(raw.high??raw.h),low=Number(raw.low??raw.l),close=Number(raw.close??raw.c);
 if(!Number.isFinite(time)||![open,high,low,close].every(Number.isFinite)||high<Math.max(open,close)||low>Math.min(open,close)||high<low)return null;
 return {time,open,high,low,close};
}
const CHART_HISTORY_DAYS=30;
const CHART_HISTORY_SECONDS=CHART_HISTORY_DAYS*24*60*60;
function chartHistoryCutoff(){return Math.floor(Date.now()/1000)-CHART_HISTORY_SECONDS}
async function loadOlderCandles(){
 const base=String(window.ICT_HISTORICAL_API_BASE||'').trim();
 const firestoreReady=!!(window.ICT_FIRESTORE_HISTORY&&typeof window.ICT_FIRESTORE_HISTORY.fetchOlder==='function');
 if((!base&&!firestoreReady)||state.historyLoading||state.historyReachedStart||!state.chartData.length||!state.chart||!state.candleSeries)return;
 const first=state.chartData[0],before=first&&first.time,cutoff=chartHistoryCutoff();
 if(!Number.isFinite(before)||before<=cutoff){state.historyReachedStart=true;return}
 const symbol=HISTORY_SYMBOLS[state.market];if(!symbol)return;
 const requestKey=[state.market,state.tf,before].join('|');if(state.historyRequestKey===requestKey)return;
 state.historyLoading=true;state.historyRequestKey=requestKey;
 const status=$('chartStatus');
 if(status)status.textContent='LOADING OLDER CANDLES…';
 try{
  let rows=[];
  if(firestoreReady){
   rows=await window.ICT_FIRESTORE_HISTORY.fetchOlder({market:state.market,interval:state.tf,before,limit:1000});
  }else{
   const url=new URL(base,window.location.href);
   url.searchParams.set('symbol',symbol);url.searchParams.set('market',state.market);
   url.searchParams.set('interval',state.tf);url.searchParams.set('before',String(before));
   url.searchParams.set('limit','1000');
   const response=await get(url.toString(),15000);
   rows=Array.isArray(response)?response:(response.bars||response.data||response.candles||[]);
  }
  const older=rows.map(normalizeHistoryBar).filter(Boolean).filter(bar=>bar.time<before&&bar.time>=cutoff);
  if(!older.length){state.historyReachedStart=true;if(status)status.textContent='30-DAY HISTORY · EARLIEST AVAILABLE';return}
  const visible=state.chart.timeScale().getVisibleLogicalRange();
  const existing=new Map(state.chartData.map(bar=>[bar.time,bar]));
  older.forEach(bar=>{if(!existing.has(bar.time))existing.set(bar.time,bar)});
  const merged=Array.from(existing.values()).sort((a,b)=>a.time-b.time);
  const inserted=merged.length-state.chartData.length;
  if(!inserted){state.historyReachedStart=true;return}
  state.chartData=merged;
  updateChartDataRange();
  state.candleSeries.setData(merged);
  if(visible)state.chart.timeScale().setVisibleLogicalRange({from:visible.from+inserted,to:visible.to+inserted});
  scheduleChartOverlayRedraw();
  if(merged[0].time<=cutoff)state.historyReachedStart=true;
  if(status)status.textContent=state.historyReachedStart?'30-DAY HISTORY READY':'HISTORY LOADED · '+merged.length.toLocaleString()+' CANDLES';
 }catch(error){
  if(status)status.textContent='HISTORY LOAD FAILED · '+String(error&&error.message||error);
 }finally{
  state.historyLoading=false;
  if(!state.historyReachedStart)state.historyRequestKey=null;
 }
}
function drawChart(bars,results){
 initChart();if(!state.candleSeries)return;
 const normalized=bars.map(x=>({time:candleEpochSeconds(x),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),isOpen:!!x.isOpen})).filter(x=>Number.isFinite(x.time)&&[x.open,x.high,x.low,x.close].every(Number.isFinite)&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)&&x.high>=x.low).sort((a,b)=>a.time-b.time);
  // Provider responses can contain duplicate timestamps; deduplicate before passing bars to Lightweight Charts.
  const byTime=new Map();normalized.forEach(bar=>byTime.set(bar.time,bar));const data=Array.from(byTime.values());
 if(!data.length)return;
 const clean=data.map(({isOpen,...bar})=>bar),scale=state.chart.timeScale();
 // Retain previously prepended history while merging each fresh rolling live snapshot.
 const combined=new Map((state.chartData||[]).map(bar=>[bar.time,bar]));
 data.forEach(bar=>combined.set(bar.time,{time:bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,isOpen:!!bar.isOpen}));
 state.chartData=Array.from(combined.values()).sort((a,b)=>a.time-b.time);
 updateChartDataRange();
 if(!state.chartHasData){
  state.candleSeries.setData(state.chartData.map(({isOpen,...bar})=>bar));const initialVisible=Math.min(250,state.chartData.length);scale.setVisibleLogicalRange({from:Math.max(0,state.chartData.length-initialVisible),to:state.chartData.length+8});state.chartHasData=true;
 }else{
  const prior=state.chartLastTime;
  const same=data.find(x=>x.time===prior);
  if(same){
   let latest={time:same.time,open:same.open,high:same.high,low:same.low,close:same.close};
   if(state.liveCandle&&state.liveCandle.time===same.time){
    latest={time:same.time,open:state.liveCandle.open,high:Math.max(same.high,state.liveCandle.high),low:Math.min(same.low,state.liveCandle.low),close:state.liveCandle.close};
   }
   try{state.candleSeries.update(latest)}catch(e){}
  }
  data.filter(x=>x.time>prior).forEach(x=>{
   const bar={time:x.time,open:x.open,high:x.high,low:x.low,close:x.close};
   try{state.candleSeries.update(bar)}catch(e){}
   state.liveCandle=x.isOpen?{...bar}:null;
  });
 }
 const last=data[data.length-1],liveTime=state.liveCandle?state.liveCandle.time:0;
 if(last.time>=liveTime){
  if(last.isOpen){
   if(state.liveCandle&&state.liveCandle.time===last.time){
    state.liveCandle={time:last.time,open:state.liveCandle.open,high:Math.max(last.high,state.liveCandle.high),low:Math.min(last.low,state.liveCandle.low),close:state.liveCandle.close};
   }else state.liveCandle={time:last.time,open:last.open,high:last.high,low:last.low,close:last.close};
  }else if(!state.liveCandle||state.liveCandle.time<last.time){state.liveCandle=null}
 }
 state.chartLastTime=Math.max(state.chartLastTime||0,last.time);
 if(state.lastPriceLine)state.lastPriceLine.applyOptions({price:(state.liveCandle||clean[clean.length-1]).close});
 const best=results[0],colors={Entry:'#70b9e8',Stop:'#f07878',TP1:'#36d39a',TP2:'#8bd8b7',TP3:'#d8b66c'};
 const desired=new Map();
 const addLine=(key,price,title,color,lineWidth,lineStyle)=>{if(Number.isFinite(price))desired.set(key,{price,title,color,lineWidth,lineStyle,axisLabelVisible:true})};
 if(best){[['Entry',best.entry],['Stop',best.stop],['TP1',(best.targets||[best.target])[0]],['TP2',(best.targets||[])[1]],['TP3',(best.targets||[])[2]]].forEach(([title,price])=>addLine(title,price,title,colors[title],title==='TP1'?2:1,LightweightCharts.LineStyle.Dashed))}
 const closedBars=bars.filter(x=>!x.isOpen&&[x.open,x.high,x.low,x.close].every(Number.isFinite));
 const chartXray=closedBars.length>=25?getMarketXray(closedBars):null;
 if(chartXray){
  addLine('BSL',chartXray.bsl,'BSL · EQH pool','#d8a85d',1,LightweightCharts.LineStyle.Dotted);
  addLine('SSL',chartXray.ssl,'SSL · EQL pool','#d8a85d',1,LightweightCharts.LineStyle.Dotted);
  addLine('Structure',chartXray.brokenLevel,chartXray.breakType,chartXray.breakSide==='bullish'?'#36d39a':'#f07878',2,LightweightCharts.LineStyle.Solid);
 }
 // Reuse existing price-line objects; only create, update or remove when a level changes.
 for(const [key,entry] of state.lineMap){if(!desired.has(key)){try{state.candleSeries.removePriceLine(entry.line)}catch(e){}state.lineMap.delete(key)}}
 for(const [key,options] of desired){
  const existing=state.lineMap.get(key);
  if(existing){if(existing.signature!==JSON.stringify(options)){existing.line.applyOptions(options);existing.signature=JSON.stringify(options)}}
  else{const line=state.candleSeries.createPriceLine(options);state.lineMap.set(key,{line,signature:JSON.stringify(options)})}
 }
 state.lines=Array.from(state.lineMap.values(),entry=>entry.line);
 const zones=chartXray?chartXray.activeZones.slice(-6).map(z=>({zone:[z.low,z.high],time:Math.floor(epochMs(z.time)/1000),side:z.side,label:z.side.toUpperCase()+' FVG · '+z.state,kind:'fvg'})).filter(z=>Number.isFinite(z.time)):[];
 const setupZones=results.slice(0,5).map(r=>({zone:r.zone,time:Math.floor(Date.parse(r.time)/1000),side:r.side,label:r.type.toUpperCase(),kind:'setup'})).filter(z=>Number.isFinite(z.time));
 state.chartZones=[...zones,...setupZones];scheduleChartOverlayRedraw();
 const markers=[];results.slice(0,8).forEach(r=>markers.push({time:Math.floor(Date.parse(r.time)/1000),position:r.side==='bullish'?'belowBar':'aboveBar',color:r.side==='bullish'?'#36d39a':'#f07878',shape:r.side==='bullish'?'arrowUp':'arrowDown',text:r.type.replace(' candidate','').replace('fair value gap','FVG').replace('liquidity sweep','Sweep').replace('order block','OB')}));
 state.baseChartMarkers=markers.sort((a,b)=>a.time-b.time);refreshLiveCandleMarker();
 $('chartTitle').textContent=state.market+' · '+state.tf.toUpperCase()+(state.tf==='1m'?' EXECUTION':' CHART');$('chartStatus').textContent=data.length+' '+state.tf.toUpperCase()+' candles · '+(last.isOpen?'CURRENT BAR':'LAST COMPLETED BAR');$('chartFoot').textContent=state.tf==='1m'?(best?'Live 1M ticks update the active OHLC candle. Chart overlays show completed-candle FVGs, confirmed liquidity pools and any closed-candle BOS/CHOCH; trade levels appear only after full setup confirmation.':'Live 1M ticks update the active candle. Structural FVG/liquidity overlays remain visible; no entry signal is shown until sweep, displacement, MSS and MTF confirmation align.'):'Viewing '+state.tf.toUpperCase()+' candles. Live provider ticks update the active candle for the selected timeframe; the countdown shows its IST close time. ICT confirmation continues across multiple timeframes.';updateChartAnalysisSummary(best);
}
function updateSimpleOverview(data){
 const title=$('simpleMarketTitle'),biasEl=$('simpleBias'),explanation=$('simpleExplanation'),situation=$('simpleSituation'),setupEl=$('simpleSetup'),next=$('simpleNextStep');
 const entryEl=$('ticketEntry'),slEl=$('ticketSl'),tpEl=$('ticketTp'),planTitle=$('chartAnalysisTitle'),planState=$('chartAnalysisState');
 if(!title||!biasEl||!explanation||!situation||!setupEl||!next)return;
 const market=marketLabel(data.market);
 title.textContent=market;
 const raw=String(data.analysis.bias||'Unclear'),low=raw.toLowerCase();
 const direction=low.includes('bull')?'BULLISH':low.includes('bear')?'BEARISH':'SIDEWAYS / UNCLEAR';
 biasEl.textContent=direction;
 biasEl.className='simple-bias '+(direction==='BULLISH'?'bullish':direction==='BEARISH'?'bearish':'neutral');
 if(direction==='BULLISH')explanation.textContent='Buyers currently look stronger. Buyers ki strength zyada dikh rahi hai; iska matlab price rise guaranteed nahi hai.';
 else if(direction==='BEARISH')explanation.textContent='Sellers currently look stronger. Sellers ki strength zyada dikh rahi hai; iska matlab price fall guaranteed nahi hai.';
 else explanation.textContent='There is no clear direction right now. Abhi market ki direction clear nahi hai, isliye trade force karne ke bajay wait karein.';
 const results=data.analysis.results||[],best=results[0];
 if(best){
  const isBuy=best.side==='bullish',side=isBuy?'BUY':'SELL';
  const target=(best.targets||[best.target]).find(Number.isFinite);
  if(entryEl)entryEl.textContent=fmt(best.entry);
  if(slEl)slEl.textContent=fmt(best.stop);
  if(tpEl)tpEl.textContent=fmt(target);
  situation.textContent=best.status==='ENTRY PRICE TOUCHED'?'Entry zone revisited · Verify current live price':'Waiting for price to revisit the entry zone';
  setupEl.textContent=side+' setup · '+best.rr+' risk/reward';
  next.textContent='Verify live price before entry';
  if(planTitle)planTitle.textContent=(isBuy?'BUY':'SELL')+' SETUP CONFIRMED · '+data.market;
  if(planState)planState.textContent=best.status||'CONFIRMED';
 }else{
  if(entryEl)entryEl.textContent='Waiting…';
  if(slEl)slEl.textContent='—';
  if(tpEl)tpEl.textContent='—';
  situation.textContent=direction==='BULLISH'?'Bullish bias only · No confirmed entry':direction==='BEARISH'?'Bearish bias only · No confirmed entry':'No confirmed ICT setup';
  setupEl.textContent='No confirmed trade plan · Abhi valid setup nahi mila';
  next.textContent='Wait for full ICT confirmation';
  if(planTitle)planTitle.textContent='No qualifying ICT setup right now';
  if(planState)planState.textContent='WAITING';
 }
}
function updateSimpleUnavailable(error){
 const market=marketLabel(state.market);
 const title=$('simpleMarketTitle'),bias=$('simpleBias'),explanation=$('simpleExplanation'),situation=$('simpleSituation'),setup=$('simpleSetup'),next=$('simpleNextStep');
 if(title)title.textContent=market;
 if(bias){bias.textContent='DATA UNAVAILABLE';bias.className='simple-bias neutral'}
 if(explanation)explanation.textContent='Live market data could not be loaded. Live market data abhi available nahi hai. No direction or trade setup will be shown until the feed responds.';
 if(situation)situation.textContent='Provider connection failed · Data feed connect nahi hua';
 if(setup)setup.textContent='No verified setup · Koi confirmed setup nahi';
 if(next)next.textContent='Use Refresh to retry · Dobara Refresh karein';
 const entry=$('ticketEntry'),sl=$('ticketSl'),tp=$('ticketTp');
 if(entry)entry.textContent='Waiting…';
 if(sl)sl.textContent='—';
 if(tp)tp.textContent='—';
 const status=$('chartAnalysisState'),heading=$('chartAnalysisTitle'),summary=$('chartAnalysisSummary');
 if(status)status.textContent='DATA UNAVAILABLE';
 if(heading)heading.textContent='Waiting for market data';
 if(summary)summary.textContent='The provider did not return a complete scan: '+String(error&&error.message||error||'Unknown error')+'. No placeholder price or signal is being displayed.';
}
function render(data){
 state.lastData=data;
 // Only let live ticks update candles after the selected snapshot is rendered.
 state.chartReadyForTicks=true;
 updateSimpleOverview(data);
 const quoteStale=tickIsStale(data.tick),marketClosed=data.tick.marketState==='closed';$('price').textContent=fmt(data.tick.mid);$('change').textContent=(quoteStale||marketClosed||data.tick.dayDiffPercent==null)?'—':(data.tick.dayDiffPercent>0?'+':'')+data.tick.dayDiffPercent.toFixed(2)+'%';$('change').style.color=(data.tick.dayDiffPercent||0)>=0?'var(--green)':'var(--red)';
 $('marketStatus').textContent=data.tick.marketState||'Unknown';$('quoteAge').textContent=age(data.tick.timestamp);$('symbolLabel').textContent=data.symbol;$('setupCount').textContent=data.analysis.results.length;$('structureTf').textContent='MTF';
 $('feedState').textContent=data.tick.marketState==='closed'?'MARKET CLOSED · LAST QUOTE':(tickIsStale(data.tick)?'STALE':'REST SNAPSHOT');$('updated').textContent='Updated '+new Date().toLocaleTimeString();
 const selectedTfBars=data.mtfBars&&data.mtfBars[state.tf];const selectedTfCount=selectedTfBars?selectedTfBars.filter(x=>!x.isOpen).length:data.analysis.bars.length;
 const mtfSummary=['5m','15m','1h','4h'].map(tf=>{const m=data.mtfStatus&&data.mtfStatus[tf];return tf.toUpperCase()+' '+(m&&m.ok?m.completed+' bars':'UNAVAILABLE'+(m&&m.reason?' ('+m.reason+')':''))}).join(' · ');
 $('feedNote').textContent='Provider: '+data.symbol+' · Quote '+age(data.tick.timestamp)+' · '+selectedTfCount+' completed '+state.tf+' candles · MTF: '+mtfSummary+'. No setup is published when required timeframe data is unavailable.';
 const chartBars=data.mtfBars&&data.mtfBars[state.tf]&&data.mtfBars[state.tf].length?data.mtfBars[state.tf]:data.analysis.bars;drawChart(chartBars,state.tf==='1m'?data.analysis.results:[]);const has15mContext=!!(data.mtfStatus&&data.mtfStatus['15m']&&data.mtfStatus['15m'].ok),xrayTf=has15mContext?'15m':state.tf,xrayBars=has15mContext?analyze(data.mtfBars['15m']).bars:data.analysis.bars;renderXray(xrayBars,data.mtf,data.analysis.results,xrayTf);notifyNewSetups(data.analysis.results);
 const bullList=$('bullishList'),bearList=$('bearishList');bullList.innerHTML='';bearList.innerHTML='';
 const bulls=data.analysis.results.filter(r=>r.side==='bullish'),bears=data.analysis.results.filter(r=>r.side==='bearish');
 if(!bulls.length)bullList.innerHTML='<div class="empty">No valid bullish setup detected. Waiting for confirmation.</div>';
 if(!bears.length)bearList.innerHTML='<div class="empty">No valid bearish setup detected. Waiting for confirmation.</div>';
 data.analysis.results.forEach((r)=>{const sideResults=r.side==='bullish'?bulls:bears;const i=sideResults.indexOf(r);const div=document.createElement('article');div.className='setup '+r.side;const dir=document.createElement('div');dir.innerHTML='<div class="direction '+r.side+'">'+r.side.toUpperCase()+'</div><h3>'+r.type+'</h3><div class="setup-status">'+(r.status||'CONFIRMED SEQUENCE')+'</div><div class="muted">Rank #'+(i+1)+' · '+new Date(r.time).toLocaleString()+'</div>';const levels=document.createElement('div');levels.className='levels';[['ENTRY',r.entry],['STOP',r.stop],['TP1',(r.targets||[r.target])[0]],['TP2',(r.targets||[])[1]],['TP3',(r.targets||[])[2]]].filter(x=>Number.isFinite(x[1])).forEach(([k,v])=>{const d=document.createElement('div');d.innerHTML='<small>'+k+'</small><b>'+fmt(v)+'</b>';levels.appendChild(d)});const why=document.createElement('div');why.className='muted';why.textContent=r.reason+' · '+(r.targetSource||'Target model')+(r.mtfText?' · MTF: '+r.mtfText:'');const score=document.createElement('div');score.className='score';score.innerHTML='<b>'+r.score+'</b><small>RULE CONFLUENCE / 100</small><small>NOT WIN-RATE · '+r.rr+' R:R</small>';div.append(dir,levels,why,score);(r.side==='bullish'?bullList:bearList).appendChild(div)});
 const diag=data.analysis.diagnostics||{},rej=diag.rejected||{};const rows=[['Selected-TF candidates',diag.candidateSetups??'—'],['Rejected · 4H/1H alignment',rej['4H/1H alignment']??'—'],['Rejected · 15M POI',rej['15M POI']??'—'],['Rejected · 5M confirmation',rej['5M confirmation']??'—'],['Rejected · no liquidity target',diag.rejectedNoLiquidityTarget??'—'],['Final valid setups',diag.finalSetups??data.analysis.results.length],['Short-term bias',data.analysis.bias],['5m structure',data.mtf&&data.mtf['5m']?data.mtf['5m'].structure:'Unavailable'],['15m structure',data.mtf&&data.mtf['15m']?data.mtf['15m'].structure:'Unavailable'],['1h structure',data.mtf&&data.mtf['1h']?data.mtf['1h'].structure:'Unavailable'],['Recent range high',fmt(data.analysis.hi)],['Recent range low',fmt(data.analysis.lo)],['Completed candles',data.analysis.bars.length],['Detected patterns',data.analysis.results.length]];$('confluence').innerHTML='';rows.forEach(([k,v])=>{const d=document.createElement('div');d.className='con-row';const a=document.createElement('span'),b=document.createElement('span');a.textContent=k;b.textContent=v;d.append(a,b);$('confluence').appendChild(d)});
}
async function waitForFirestoreHistory(timeoutMs=5000){
 if(window.ICT_FIRESTORE_HISTORY)return true;
 if(window.ICT_FIRESTORE_HISTORY_ERROR)return false;
 await new Promise(resolve=>{
  let settled=false;
  const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);window.removeEventListener('ict-firestore-history-ready',finish);resolve()};
  const timer=setTimeout(finish,timeoutMs);
  window.addEventListener('ict-firestore-history-ready',finish,{once:true});
 });
 return !!window.ICT_FIRESTORE_HISTORY;
}
async function scanMarket(market){
  const selectedTf=state.tf;
  const symbol=await resolveSymbol(market),intervals=['1m','5m','15m','1h','4h'];
 const candleLimits={'1m':1000,'5m':288,'15m':192,'1h':360,'4h':180};
 const responses=await Promise.all([get(API+'/'+encodeURIComponent(symbol)),...intervals.map(tf=>get(API+'/'+encodeURIComponent(symbol)+'/ohlc?interval='+tf+'&limit='+candleLimits[tf]).catch(err=>({_error:err.message,bars:[]})))]);
 const tick=responses[0],mtf={},mtfStatus={};let selectedBars=[];
 const mtfBars={};
 if(!tick||String(tick.symbol||'').toUpperCase()!==symbol||num(tick.mid)===null)throw Error('Provider returned an invalid '+market+' quote for '+symbol+'.');
 // Wait briefly for the Firebase module on first page load, then merge its persisted candles.
 if(market===state.market)await waitForFirestoreHistory();
 // Merge persisted closed candles for the selected market into every timeframe.
 // Live provider rows win on duplicate timestamps so the active candle stays current.
 let savedHistory={};
 if(market===state.market&&window.ICT_FIRESTORE_HISTORY&&typeof window.ICT_FIRESTORE_HISTORY.fetchRecent==='function'){
  const historyRows=await Promise.all(intervals.map(tf=>window.ICT_FIRESTORE_HISTORY.fetchRecent({market,interval:tf,limit:1000}).catch(error=>{console.warn('Saved '+tf+' history unavailable:',error);return []})));
  intervals.forEach((tf,index)=>{savedHistory[tf]=historyRows[index]||[]});
 }
 intervals.forEach((tf,i)=>{
  const response=responses[i+1],providerBars=response.bars||response.data||response.candles||[];
  const merged=new Map();
  (savedHistory[tf]||[]).forEach(row=>{const bar=normalizeHistoryBar(row);if(bar)merged.set(bar.time,{time:bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,isOpen:false})});
  providerBars.forEach(row=>{const time=candleEpochSeconds(row);if(Number.isFinite(time))merged.set(time,row)});
  const bars=Array.from(merged.values()).sort((a,b)=>candleEpochSeconds(a)-candleEpochSeconds(b));
  mtfBars[tf]=bars;if(tf===selectedTf)selectedBars=bars;
  try{
   const a=analyze(bars),x=getMarketXray(a.bars);
   mtf[tf]={bias:a.bias,structure:x.structure,bars:a.bars.length,xray:x,setups:a.results,confirmations:a.confirmations};
   mtfStatus[tf]={ok:true,completed:a.bars.length};
  }catch(e){
   mtf[tf]={bias:'Unavailable',structure:'Unavailable',bars:0,xray:null,setups:[]};
   mtfStatus[tf]={ok:false,completed:0,reason:response._error||e.message};
  }
 });
 if(!selectedBars.length)throw Error('Selected '+selectedTf.toUpperCase()+' timeframe candles are unavailable for '+market+'. '+(mtfStatus[selectedTf]&&mtfStatus[selectedTf].reason||''));
 const analysis=attachMtfLiquidityTargets(applyMtfEntryGate(analyze(selectedBars,mtfBars['1h']),mtf),mtfBars);
 // Never publish actionable setups from an old quote or a closed session.
 if(tickIsStale(tick)||tick.marketState==='closed'){
  analysis.results=[];
  analysis.bias=tick.marketState==='closed'?'Market closed':'Unavailable';
 }
 return {market,symbol,tick,analysis,mtf,mtfBars,mtfStatus,scannedAt:new Date().toISOString()};
}
function renderRadar(result){
 // The compact radar has dedicated XAUUSD and NAS100 cards only.
 // Do not mislabel USDJPY, EURUSD or BTCUSD results as NAS100.
 if(!['XAUUSD','NAS100'].includes(result.market))return;
 const p=result.market==='XAUUSD'?'radarXau':'radarNas',set=(suffix,value)=>{const el=$(p+suffix);if(el)el.textContent=value};
 set('State',tickIsStale(result.tick)?'STALE':(result.tick.marketState==='closed'?'MARKET CLOSED':'SCANNED'));set('Price',fmt(result.tick.mid));set('Bias',result.analysis.bias);set('Setups',String(result.analysis.results.length));
 const best=result.analysis.results[0];set('Best',best?best.side.toUpperCase()+' · '+best.type+' · '+best.rr+' R:R':'No qualifying setup detected');
 set('Time','Updated '+new Date(result.scannedAt).toLocaleTimeString());
 const card=$(p);if(card)card.dataset.market=result.market;
}
function renderRadarError(market,error){
 if(!['XAUUSD','NAS100'].includes(market))return;
 const p=market==='XAUUSD'?'radarXau':'radarNas',set=(suffix,value)=>{const el=$(p+suffix);if(el)el.textContent=value};
 set('State','UNAVAILABLE');set('Price','—');set('Bias','Unavailable');set('Setups','—');set('Best',error.message);set('Time','Last scan failed');
}
async function waitForIdleScan(){
  return new Promise(resolve=>{
   if('requestIdleCallback' in window)requestIdleCallback(()=>resolve(),{timeout:1800});
   else setTimeout(resolve,350);
  });
 }
 async function scanRadarInBackground(){
  const markets=['XAUUSD','NAS100','US30','USDJPY','EURUSD','BTCUSD'];
  for(const market of markets){
   if(market===state.market)continue;
   await waitForIdleScan();
   while(state.scanning)await new Promise(resolve=>setTimeout(resolve,300));
   try{const result=await scanMarket(market);renderRadar(result)}
   catch(error){renderRadarError(market,error)}
   await new Promise(resolve=>setTimeout(resolve,250));
  }
 }
 async function scan(selectedOnly=false){
 if(state.scanning){state.scanRequested=true;return}state.scanning=true;
 const scanMarketSelection=state.market,scanTimeframeSelection=state.tf;
  const markets=selectedOnly?[scanMarketSelection]:['XAUUSD','NAS100','US30','USDJPY','EURUSD','BTCUSD'];
 // Keep the initial/manual radar scan comprehensive, but let the recurring
 // refresh focus on the selected instrument to reduce background CPU/network load.
 $('feedState').textContent=selectedOnly?'REFRESHING '+scanMarketSelection:'SCANNING ALL MARKETS';$('radarStatus').textContent='SCANNING';const retryButton=$('refresh');if(retryButton)retryButton.textContent='Scanning…';
 $('bullishList').innerHTML='<div class="loading">Scanning bullish setups…</div>';$('bearishList').innerHTML='<div class="loading">Scanning bearish setups…</div>';
 try{
  const results=await Promise.allSettled(markets.map(scanMarket));
  let selected=null,success=0;
  results.forEach((result,i)=>{const market=markets[i];if(result.status==='fulfilled'){success++;renderRadar(result.value);if(market===scanMarketSelection)selected=result.value}else renderRadarError(market,result.reason)});
  $('radarStatus').textContent=success===markets.length?(selectedOnly?'SELECTED MARKET UPDATED':'ALL MARKETS SCANNED'):success>0?'PARTIAL DATA':'DATA UNAVAILABLE';
  if(scanMarketSelection!==state.market||scanTimeframeSelection!==state.tf){state.scanRequested=true;return}
  if(!selected)throw Error(state.market+' scan unavailable. See Market Radar for each market status.');
  state.symbol=selected.symbol;
  const retryButton=$('refresh');if(retryButton)retryButton.textContent='↻ Refresh scan';
  connectLive(selected.symbol).catch(error=>{$('feedState').textContent='LIVE STREAM UNAVAILABLE · REST SNAPSHOT';const note=$('feedNote');if(note)note.textContent+=' SignalR: '+String(error&&error.message||error);});
  render(selected);
 }catch(e){
  const retryButton=$('refresh');if(retryButton)retryButton.textContent='↻ Retry';
  // A temporary REST scan failure must never erase the chart or its locally
  // retained Firestore history. Keep the last good snapshot visible.
  const hasPreviousData=!!state.lastData;
  if(!hasPreviousData){state.lastTickAt=0;state.symbol=null;updateSimpleUnavailable(e);}
  $('feedState').textContent=hasPreviousData?'FEED INTERRUPTED · LAST DATA RETAINED':'DATA UNAVAILABLE';
  $('updated').textContent=hasPreviousData?'Waiting for feed recovery':'Scan could not complete';
  const chartStatus=$('chartStatus'),chartFoot=$('chartFoot');
  if(chartStatus)chartStatus.textContent=hasPreviousData?'FEED INTERRUPTED · CHART RETAINED':'DATA UNAVAILABLE';
  if(chartFoot)chartFoot.textContent=hasPreviousData?'Showing the last successfully loaded candles. Live updates will resume when the provider responds.':'Live candles could not be loaded: '+e.message+' · Use Refresh to retry.';
  if(!hasPreviousData){
   if(!state.chart){const chartEl=$('marketChart');if(chartEl){const note=document.createElement('div');note.className='tv-loading';note.textContent='Market data unavailable — '+e.message;chartEl.replaceChildren(note)}}
   const message=document.createElement('div');message.className='empty';message.textContent=e.message+' No placeholder prices or signals are displayed. Try again later.';
   $('bullishList').replaceChildren(message.cloneNode(true));$('bearishList').replaceChildren(message);
   $('feedNote').textContent='Provider response: '+e.message;$('setupCount').textContent='0';$('price').textContent='—';$('change').textContent='—';$('marketStatus').textContent='Unavailable';
  }else{
   $('feedNote').textContent='Temporary provider scan error: '+e.message+' · Last good candles and analysis are retained.';
  }
 }finally{state.scanning=false;if(state.scanRequested){state.scanRequested=false;scan()}}
}
const modeToggle=$('modeToggle');
function setTerminalMode(mode){
 const pro=mode==='pro';
 document.body.classList.toggle('pro-mode',pro);
 document.body.classList.toggle('simple-mode',!pro);
 if(modeToggle){modeToggle.textContent=pro?'Switch to Simple Mode':'Switch to Pro Mode';modeToggle.setAttribute('aria-pressed',String(pro));}
}
setTerminalMode('simple');
if(modeToggle)modeToggle.addEventListener('click',()=>setTerminalMode(document.body.classList.contains('simple-mode')?'pro':'simple'));
document.querySelectorAll('.market').forEach(btn=>{btn.classList.toggle('active',btn.dataset.market===state.market);btn.addEventListener('click',()=>{document.querySelectorAll('.market').forEach(x=>x.classList.remove('active'));btn.classList.add('active');state.market=btn.dataset.market;try{localStorage.setItem('ictflow:selected-market',state.market)}catch(e){}state.symbol=null;state.lastData=null;state.lastTickAt=0;state.liveCandle=null;state.pendingLiveCandle=null;resetChartForMarket();scan()})});
$('timeframe').value=state.tf;$('timeframe').disabled=false;$('timeframe').addEventListener('change',()=>{const selected=$('timeframe').value;state.tf=['1m','5m','15m','1h','4h'].includes(selected)?selected:'1m';try{localStorage.setItem('ictflow:selected-timeframe',state.tf)}catch(e){}resetChartForMarket();updateCandleTimer();scan()});
$('refresh').addEventListener('click',()=>{
 scan(true).then(scanRadarInBackground);
 if(!window.LightweightCharts){
  ensureChartLibrary().then(()=>{
   const status=$('chartStatus');if(status)status.textContent=state.lastData?'CHART READY · DATA LOADED':'CHART READY · WAITING FOR DATA';
   if(state.lastData){const bars=state.lastData.mtfBars&&state.lastData.mtfBars[state.tf]&&state.lastData.mtfBars[state.tf].length?state.lastData.mtfBars[state.tf]:state.lastData.analysis.bars;drawChart(bars,state.tf==='1m'?state.lastData.analysis.results:[])}
  }).catch(error=>{const status=$('chartStatus');if(status)status.textContent='CHART LIBRARY ERROR · '+error.message});
 }
});
const alertBtn=$('enableAlerts');if(alertBtn)alertBtn.addEventListener('click',async()=>{
 if(!('Notification'in window)){$('alertStatus').textContent='Browser notifications are not supported.';return}
 const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
 state.alertsEnabled=permission==='granted';alertBtn.textContent=state.alertsEnabled?'Alerts enabled ✓':'Enable alerts';
 $('alertStatus').textContent=state.alertsEnabled?'Browser alerts are active while this page is open.':'Notification permission was not granted.';
});
function refreshFeedFreshness(){
 const tick=state.lastData&&state.lastData.tick;
 if(tick&&tick.marketState==='closed'){$('feedState').textContent='MARKET CLOSED · LAST QUOTE';return}
 if(state.lastTickAt){
  const ageMs=Date.now()-state.lastTickAt;
  if(ageMs<=120000){$('feedState').textContent='LIVE STREAM';return}
  $('feedState').textContent='STALE';
  return;
 }
 if(tick){$('feedState').textContent=tickIsStale(tick)?'STALE':'REST SNAPSHOT';}
}
updateChartClock();updateCandleTimer();setInterval(updateChartClock,1000);setInterval(updateCandleTimer,1000);setInterval(refreshFeedFreshness,5000);setInterval(pollLiveQuote,2000);
ensureChartLibrary().then(()=>{initChart();const status=$('chartStatus');if(status)status.textContent=state.lastData?'CHART READY · DATA LOADED':'CHART READY · WAITING FOR DATA';if(state.lastData){const bars=state.lastData.mtfBars&&state.lastData.mtfBars[state.tf]&&state.lastData.mtfBars[state.tf].length?state.lastData.mtfBars[state.tf]:state.lastData.analysis.bars;drawChart(bars,state.tf==='1m'?state.lastData.analysis.results:[])}}).catch(e=>{const status=$('chartStatus'),foot=$('chartFoot');if(status)status.textContent='CHART LIBRARY ERROR';if(foot)foot.textContent=e.message});
let paperTradeHistoryCache=[];
async function loadPaperTradeHistory(append=false){
 const status=$('paperHistoryStatus'),body=$('paperTradeRows'),button=$('paperHistoryRefresh'),loadMore=$('paperHistoryLoadMore');
 if(!body)return;
 if(status)status.textContent='Loading trade ledger…';
 if(button)button.disabled=true;
 try{
  await waitForFirestoreHistory(7000);
  if(!window.ICT_FIRESTORE_HISTORY||typeof window.ICT_FIRESTORE_HISTORY.fetchTradeHistory!=='function'){
   throw new Error('Firestore history module is unavailable.');
  }
  const page=await window.ICT_FIRESTORE_HISTORY.fetchTradeHistory({market:'ALL',limit:100,reset:!append});
  const trades=append?paperTradeHistoryCache.concat(page):page;
  paperTradeHistoryCache=trades;
  const closed=trades.filter(t=>t.result==='WIN'||t.result==='LOSS');
  const wins=closed.filter(t=>t.result==='WIN'),losses=closed.filter(t=>t.result==='LOSS');
  const profit=wins.reduce((sum,t)=>sum+Math.max(0,Number(t.pnlPoints)||0),0);
  const loss=losses.reduce((sum,t)=>sum+Math.abs(Math.min(0,Number(t.pnlPoints)||0)),0);
  const net=profit-loss,netR=closed.reduce((sum,t)=>sum+(Number(t.rMultiple)||0),0);
  const active=trades.filter(t=>t.status==='PENDING'||t.status==='OPEN').length;
  const set=(id,value)=>{const el=$(id);if(el)el.textContent=String(value)};
  set('paperTotalTrades',trades.length);
  set('paperWinRate',closed.length?(wins.length/closed.length*100).toFixed(1)+'%':'—');
  set('paperClosedCount',closed.length+' closed · '+wins.length+' wins / '+losses.length+' losses');
  set('paperGrossProfit',profit.toFixed(2));
  set('paperGrossLoss',loss.toFixed(2));
  set('paperNetPnl',(net>0?'+':'')+net.toFixed(2));
  set('paperNetR',(netR>0?'+':'')+netR.toFixed(2)+'R total');
  set('paperActiveTrades',active);
  const fragment=document.createDocumentFragment();
  const fmtPrice=v=>v==null||v===''?'—':(Number.isFinite(Number(v))?Number(v).toFixed(2):'—');
  const fmtDate=v=>{const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString():'—'};
  const cell=(tr,value)=>{const td=document.createElement('td');td.style.padding='9px 8px';td.style.borderTop='1px solid rgba(217,180,95,.10)';td.textContent=value;tr.appendChild(td)};
  trades.forEach(t=>{
   const tr=document.createElement('tr');
   cell(tr,fmtDate(t.setupTime));cell(tr,t.market||'—');cell(tr,t.direction||String(t.side||'—').toUpperCase());
   cell(tr,fmtPrice(t.entry));cell(tr,fmtPrice(t.stopLoss));cell(tr,fmtPrice(t.target));
   const bestLabel=t.bestPrice==null?'—':fmtPrice(t.bestPrice)+(t.bestPriceTime?' · '+new Date(t.bestPriceTime).toLocaleString():'');
   cell(tr,bestLabel);
   cell(tr,t.maxFavorablePoints==null?'—':fmtPrice(t.maxFavorablePoints));
   cell(tr,t.maxRetracementPoints==null?'—':fmtPrice(t.maxRetracementPoints)+' ('+Number(t.maxRetracementPercentOfMfe||0).toFixed(1)+'%) · final '+fmtPrice(t.retracementPoints));
   cell(tr,t.maxAdversePoints==null?'—':fmtPrice(t.maxAdversePoints));
   cell(tr,t.exit==null?'—':fmtPrice(t.exit));cell(tr,t.result||t.status||'—');
   const pnl=t.pnlPoints==null?'—':(Number(t.pnlPoints)>0?'+':'')+fmtPrice(t.pnlPoints);
   cell(tr,pnl);cell(tr,t.rMultiple==null?'—':(Number(t.rMultiple)>0?'+':'')+Number(t.rMultiple).toFixed(2)+'R');
   fragment.appendChild(tr);
  });
  body.replaceChildren(fragment);
  if(!trades.length){
   const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=14;td.style.padding='18px';td.style.textAlign='center';td.style.color='#9aa4b2';
   td.textContent='No paper trades recorded yet. The background engine will add only fully confirmed strategy setups.';tr.appendChild(td);body.appendChild(tr);
  }
  if(loadMore){
   loadMore.disabled=!window.ICT_FIRESTORE_HISTORY.hasMoreTradeHistory();
   loadMore.textContent=loadMore.disabled?'All trade history loaded':'Load older trades';
  }
  if(status)status.textContent='Updated '+new Date().toLocaleTimeString()+' · '+trades.length+' records loaded';
 }catch(error){
  if(status)status.textContent='History unavailable: '+error.message;
  body.innerHTML='<tr><td colspan="14" style="padding:18px;text-align:center;color:#ff9aa8;">Could not read the paper-trade ledger. Check Firestore rules publishing.</td></tr>';
 }finally{if(button)button.disabled=false}
}
const paperRefresh=$('paperHistoryRefresh'),paperLoadMore=$('paperHistoryLoadMore');
if(paperRefresh)paperRefresh.addEventListener('click',()=>loadPaperTradeHistory(false));
if(paperLoadMore)paperLoadMore.addEventListener('click',()=>loadPaperTradeHistory(true));

loadPaperTradeHistory(false);
scan(true).then(scanRadarInBackground);state.timer=setInterval(()=>scan(true),60000);
})();