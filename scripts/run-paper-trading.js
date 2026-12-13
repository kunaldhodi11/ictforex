'use strict';
/**
 * ICT Forex automatic paper-trade tracker.
 * Runs after the server-side candle recorder in GitHub Actions.
 * Uses strategy functions extracted from institutional-flow.js.
 * No broker connection or order execution.
 * Triggered by scheduled runs and paper-engine updates.
 */
const admin = require('firebase-admin');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'assets/js/institutional-flow.js'), 'utf8');
const MARKETS = ['XAUUSD', 'NAS100', 'US30', 'USDJPY', 'EURUSD', 'BTCUSD'];
const TIMEFRAMES = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, '4h': 240 };
const MAX_BARS = 1000, ENTRY_TTL_MINUTES = 720, SIGNAL_MAX_AGE_MINUTES = 10;
const API = 'https://biquote.io/api';
const TF_LIMITS = { '5m':288, '15m':192, '1h':360, '4h':180 };
const TF_SECONDS = { '1m':60, '5m':300, '15m':900, '1h':3600, '4h':14400 };

function extract(startMarker, endMarker, label) {
  const start = SOURCE.indexOf(startMarker), end = SOURCE.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error('Cannot extract strategy function: ' + label);
  return SOURCE.slice(start, end);
}
function buildStrategy() {
  const helpers = [
    "function num(v){return typeof v==='number'&&Number.isFinite(v)?v:null}",
    "function avg(a){return a.reduce((s,x)=>s+x,0)/(a.length||1)}",
    "function fmt(v){return v==null?'—':Number(v).toFixed(2)}",
    "function candleEpochSeconds(c){const v=c&&(c.openTime??c.time??c.timestamp??c.date??c.datetime);if(typeof v==='number')return Math.floor(v>1e12?v/1000:v);const n=Date.parse(v);return Number.isFinite(n)?Math.floor(n/1000):NaN}",
    "function dayDateKey(d){return d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0')}"
  ].join('\n');
  const functions = [
    extract('function getConfirmedPeriodLiquidity(hourlyBars){', '\nfunction dayDateKey', 'period liquidity'),
    extract('function analyze(bars){', '\nfunction applyMtfEntryGate', 'analyze'),
    extract('function applyMtfEntryGate(analysis,mtf){', '\n function attachMtfLiquidityTargets', 'MTF gate'),
    extract('function attachMtfLiquidityTargets(analysis,mtfBars){', '\n function getMarketXray', 'liquidity targets'),
    extract('function getMarketXray(bars){', '\nfunction addXrayEvent', 'market X-ray')
  ].join('\n');
  return new Function(helpers + '\n' + functions + '\nreturn {analyze,applyMtfEntryGate,attachMtfLiquidityTargets,getMarketXray};')();
}
const strategy = buildStrategy();

function toBar(doc) {
  const d=doc.data(), time=Number(d.time);
  const bar={time,symbol:d.symbol||null,openTime:new Date(time*1000).toISOString(),closeTime:new Date((time+60)*1000).toISOString(),
    open:Number(d.open),high:Number(d.high),low:Number(d.low),close:Number(d.close),isOpen:false};
  if(!Number.isFinite(time)||![bar.open,bar.high,bar.low,bar.close].every(Number.isFinite)||
    bar.high<Math.max(bar.open,bar.close)||bar.low>Math.min(bar.open,bar.close)||bar.high<bar.low)return null;
  return bar;
}
function resample(bars,minutes) {
  const seconds=minutes*60,groups=new Map();
  for(const b of bars){const bucket=Math.floor(b.time/seconds)*seconds;if(!groups.has(bucket))groups.set(bucket,[]);groups.get(bucket).push(b)}
  const out=[];
  for(const [bucket,rows] of groups){
    rows.sort((a,b)=>a.time-b.time);
    if(rows.length!==minutes||rows[0].time!==bucket)continue;
    let complete=true;for(let i=0;i<rows.length;i++)if(rows[i].time!==bucket+i*60){complete=false;break}
    if(!complete)continue;
    out.push({openTime:new Date(bucket*1000).toISOString(),closeTime:new Date((bucket+seconds)*1000).toISOString(),
      open:rows[0].open,high:Math.max(...rows.map(x=>x.high)),low:Math.min(...rows.map(x=>x.low)),
      close:rows[rows.length-1].close,isOpen:false});
  }
  return out;
}
function buildAnalysis(bars,providerMtfBars) {
  const mtfBars={'1m':bars,...(providerMtfBars||{})};
  for(const [tf,minutes] of Object.entries(TIMEFRAMES))if(tf!=='1m'&&!mtfBars[tf])mtfBars[tf]=resample(bars,minutes);
  const mtf={};
  for(const tf of ['5m','15m','1h','4h']){
    try{const a=strategy.analyze(mtfBars[tf]),x=strategy.getMarketXray(a.bars);
      mtf[tf]={bias:a.bias,structure:x.structure,bars:a.bars.length,xray:x,setups:a.results,confirmations:a.confirmations};
    }catch(error){mtf[tf]={bias:'Unavailable',structure:'Unavailable',bars:mtfBars[tf].length,xray:null,setups:[],confirmations:[]}}
  }
  const base=strategy.analyze(bars,mtfBars['1h']);
  const gated=strategy.applyMtfEntryGate(base,mtf);
  const analysis=strategy.attachMtfLiquidityTargets(gated,mtfBars);
  return {mtfBars,mtf,analysis};
}
function stableId(market,setup){return crypto.createHash('sha256').update([market,setup.side,setup.time,setup.type].join('|')).digest('hex').slice(0,40)}
function priceReached(bar,price){return bar.low<=price&&bar.high>=price}
function pnlFor(side,entry,exit){return (side==='bullish'?1:-1)*(exit-entry)}
async function loadBars(db,market){
  const snap=await db.collection('marketCandles').doc(market).collection('bars_1m').orderBy('time','desc').limit(MAX_BARS).get();
  return snap.docs.map(toBar).filter(Boolean).sort((a,b)=>a.time-b.time);
}
async function fetchProviderBars(symbol,tf,limit) {
  const response=await fetch(API+'/'+encodeURIComponent(symbol)+'/ohlc?interval='+encodeURIComponent(tf)+'&limit='+limit,{cache:'no-store'});
  if(!response.ok)throw new Error('Provider '+tf+' HTTP '+response.status);
  const payload=await response.json(),rows=Array.isArray(payload)?payload:(payload.bars||payload.data||payload.candles||[]);
  const seconds=TF_SECONDS[tf],now=Math.floor(Date.now()/1000),out=[];
  for(const row of rows){
    const rawTime=row.openTime??row.time??row.timestamp??row.date??row.datetime;
    let time=typeof rawTime==='number'?Math.floor(rawTime>1e12?rawTime/1000:rawTime):NaN;
    if(!Number.isFinite(time)&&typeof rawTime==='string')time=/^\d+(?:\.\d+)?$/.test(rawTime.trim())?Math.floor(Number(rawTime)):Math.floor(Date.parse(rawTime)/1000);
    const open=Number(row.open??row.o),high=Number(row.high??row.h),low=Number(row.low??row.l),close=Number(row.close??row.c);
    if(!Number.isFinite(time)||![open,high,low,close].every(Number.isFinite)||high<Math.max(open,close)||low>Math.min(open,close)||high<low)continue;
    const isOpen=typeof row.isOpen==='boolean'?row.isOpen:time+seconds>now-3;
    if(isOpen)continue;
    out.push({time,openTime:new Date(time*1000).toISOString(),closeTime:new Date((time+seconds)*1000).toISOString(),open,high,low,close,isOpen:false});
  }
  return out.sort((a,b)=>a.time-b.time);
}
async function loadProviderMtf(symbol) {
  const entries=await Promise.all(Object.entries(TF_LIMITS).map(async ([tf,limit])=>[tf,await fetchProviderBars(symbol,tf,limit)]));
  return Object.fromEntries(entries);
}
async function createNewSetups(db,market,bars){
  if(bars.length<500)return 0;
  const latest=bars[bars.length-1],symbol=bars[bars.length-1].symbol;
  if(!symbol)throw new Error('Recorded candle has no provider symbol; cannot verify MTF market data.');
  const providerMtfBars=await loadProviderMtf(symbol),{analysis}=buildAnalysis(bars,providerMtfBars);
  const candidates=analysis.results.filter(r=>{
    const t=Date.parse(r.time),age=(latest.time*1000-t)/60000;
    return Number.isFinite(t)&&age>=-1&&age<=SIGNAL_MAX_AGE_MINUTES&&Number.isFinite(r.entry)&&
      Number.isFinite(r.stop)&&Array.isArray(r.targets)&&r.targets.length;
  });
  let created=0;
  for(const setup of candidates){
    const id=stableId(market,setup),ref=db.collection('paperTrades').doc(market).collection('trades').doc(id);
    const added=await db.runTransaction(async tx=>{
      const existing=await tx.get(ref);if(existing.exists)return false;
      const targets=setup.targets.slice(0,3);
      tx.create(ref,{
        tradeId:id,market,symbol:market,side:setup.side,direction:setup.side==='bullish'?'BUY':'SELL',
        setupType:setup.type,setupTime:setup.time,entry:Number(setup.entry),stopLoss:Number(setup.stop),
        targets:targets.map(Number),target:Number(targets[0]),targetLevels:setup.targetLevels||[],
        rr:setup.rr||null,targetSource:setup.targetSource||null,mtfConfirmation:setup.mtfConfirmation||null,
        status:'PENDING',result:'PENDING',highestTargetHit:0,exit:null,pnlPoints:null,rMultiple:null,
        bestPrice:null,bestPriceTime:null,maxFavorablePoints:0,maxFavorableR:0,
        maxAdversePrice:null,maxAdversePoints:0,maxAdverseR:0,
        retracementPoints:0,retracementPercentOfMfe:0,maxRetracementPoints:0,maxRetracementPercentOfMfe:0,
        lastObservedPrice:null,lastObservedTime:null,
        lastProcessedBarTime:Math.floor(Date.parse(setup.time)/1000)-60,
        createdAt:admin.firestore.FieldValue.serverTimestamp(),updatedAt:admin.firestore.FieldValue.serverTimestamp(),
        executionModel:'1m OHLC paper simulation; no broker execution; excursion values use completed-candle highs/lows; stop wins same-candle SL/TP ambiguity'
      });
      return true;
    });
    if(added)created++;
  }
  return created;
}
async function processExistingTrades(db,market,bars){
  const ref=db.collection('paperTrades').doc(market).collection('trades');
  const snap=await ref.where('status','in',['PENDING','OPEN']).get();let updated=0;
  for(const doc of snap.docs){
    const trade=doc.data(),cursor=Number(trade.lastProcessedBarTime||0),pendingBars=bars.filter(b=>b.time>cursor);
    if(!pendingBars.length)continue;
    let status=trade.status,result=trade.result||status,filledAt=trade.filledAt||null;
    let exit=trade.exit??null,exitTime=trade.exitTime??null,pnlPoints=trade.pnlPoints??null,rMultiple=trade.rMultiple??null;
    let highestTargetHit=Number(trade.highestTargetHit||0),exitReason=trade.exitReason||null,lastProcessedBarTime=cursor;
    let bestPrice=trade.bestPrice!=null&&Number.isFinite(Number(trade.bestPrice))?Number(trade.bestPrice):null;
    let bestPriceTime=trade.bestPriceTime||null;
    let maxFavorablePoints=Number(trade.maxFavorablePoints||0),maxFavorableR=Number(trade.maxFavorableR||0);
    let maxAdversePrice=trade.maxAdversePrice!=null&&Number.isFinite(Number(trade.maxAdversePrice))?Number(trade.maxAdversePrice):null;
    let maxAdversePoints=Number(trade.maxAdversePoints||0),maxAdverseR=Number(trade.maxAdverseR||0);
    let retracementPoints=Number(trade.retracementPoints||0),retracementPercentOfMfe=Number(trade.retracementPercentOfMfe||0);
    let maxRetracementPoints=Number(trade.maxRetracementPoints||0),maxRetracementPercentOfMfe=Number(trade.maxRetracementPercentOfMfe||0);
    let lastObservedPrice=trade.lastObservedPrice??null,lastObservedTime=trade.lastObservedTime||null;
    const entry=Number(trade.entry),stop=Number(trade.stopLoss),targets=(trade.targets||[trade.target]).map(Number),risk=Math.abs(entry-stop);
    for(const bar of pendingBars){
      if(status==='PENDING'){
        const gapThrough=trade.side==='bullish'?bar.open<entry:bar.open>entry;
        if(!gapThrough&&priceReached(bar,entry)){status='OPEN';result='OPEN';filledAt=new Date(bar.time*1000).toISOString()}
        else if((bar.time*1000-Date.parse(trade.setupTime))/60000>ENTRY_TTL_MINUTES){
          status='CLOSED';result='EXPIRED';exitReason='Entry not reached within 12 hours';exitTime=new Date(bar.time*1000).toISOString();
        }
      }
      if(status==='OPEN'){
        // Record the best and worst completed-1m-candle excursion for every filled strategy trade.
        // Bullish best = highest high; bearish best = lowest low. Adverse is the opposite extreme.
        const favorablePrice=trade.side==='bullish'?bar.high:bar.low;
        const adversePrice=trade.side==='bullish'?bar.low:bar.high;
        const favorableMove=Math.max(0,pnlFor(trade.side,entry,favorablePrice));
        const adverseMove=Math.max(0,-pnlFor(trade.side,entry,adversePrice));
        if(bestPrice===null||(trade.side==='bullish'?favorablePrice>bestPrice:favorablePrice<bestPrice)){
          bestPrice=favorablePrice;bestPriceTime=new Date(bar.time*1000).toISOString();
        }
        if(maxAdversePrice===null||(trade.side==='bullish'?adversePrice<maxAdversePrice:adversePrice>maxAdversePrice))maxAdversePrice=adversePrice;
        maxFavorablePoints=Math.max(maxFavorablePoints,favorableMove);
        maxFavorableR=risk>0?maxFavorablePoints/risk:0;
        maxAdversePoints=Math.max(maxAdversePoints,adverseMove);
        maxAdverseR=risk>0?maxAdversePoints/risk:0;
        const stopHit=trade.side==='bullish'?bar.low<=stop:bar.high>=stop;
        const hitIndex=targets.findIndex(t=>priceReached(bar,t));
        if(stopHit){exit=stop;exitReason='STOP_LOSS';status='CLOSED';result='LOSS'}
        else if(hitIndex>=0){highestTargetHit=Math.max(highestTargetHit,hitIndex+1);exit=targets[hitIndex];exitReason='TAKE_PROFIT_'+(hitIndex+1);status='CLOSED';result='WIN'}
        if(status==='CLOSED'){exitTime=new Date(bar.time*1000).toISOString();pnlPoints=pnlFor(trade.side,entry,Number(exit));rMultiple=risk>0?pnlPoints/risk:null}
      }
      if(status==='OPEN'||status==='CLOSED'){
        lastObservedPrice=status==='CLOSED'&&exit!==null?Number(exit):bar.close;
        lastObservedTime=new Date(bar.time*1000).toISOString();
        retracementPoints=bestPrice===null?0:Math.max(0,trade.side==='bullish'?bestPrice-lastObservedPrice:lastObservedPrice-bestPrice);
        retracementPercentOfMfe=maxFavorablePoints>0?(retracementPoints/maxFavorablePoints)*100:0;
        maxRetracementPoints=Math.max(maxRetracementPoints,retracementPoints);
        maxRetracementPercentOfMfe=Math.max(maxRetracementPercentOfMfe,retracementPercentOfMfe);
      }
      lastProcessedBarTime=bar.time;if(status==='CLOSED')break;
    }
    await doc.ref.update({status,result,filledAt,exit,exitTime,pnlPoints,rMultiple,highestTargetHit,exitReason,
      bestPrice,bestPriceTime,maxFavorablePoints,maxFavorableR,maxAdversePrice,maxAdversePoints,maxAdverseR,
      retracementPoints,retracementPercentOfMfe,maxRetracementPoints,maxRetracementPercentOfMfe,lastObservedPrice,lastObservedTime,
      lastProcessedBarTime,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    updated++;
  }
  return updated;
}
if(process.env.PAPER_TRADING_SELF_TEST==='1'){
  console.log('Paper-trading strategy runtime loaded successfully.');
  process.exit(0);
}
async function main(){
  const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;if(!raw)throw new Error('Missing FIREBASE_SERVICE_ACCOUNT_JSON secret.');
  const account=JSON.parse(raw),projectId=process.env.FIREBASE_PROJECT_ID||account.project_id;
  admin.initializeApp({credential:admin.credential.cert(account),projectId});const db=admin.firestore(),summary={};
  for(const market of MARKETS){
    try{const bars=await loadBars(db,market),processed=await processExistingTrades(db,market,bars),created=await createNewSetups(db,market,bars);
      summary[market]={candles:bars.length,processedTrades:processed,newSetups:created};
      console.log(JSON.stringify({at:new Date().toISOString(),market,...summary[market]}));
    }catch(error){summary[market]={error:error.message};console.error(JSON.stringify({at:new Date().toISOString(),market,error:error.stack||error.message}))}
  }
  console.log(JSON.stringify({paperTradingCycle:'complete',projectId,summary}));
  if(Object.values(summary).every(x=>x.error))throw new Error('Paper-trading engine failed for every market.');
}
main().catch(error=>{console.error('PAPER_TRADING_FATAL:',error.stack||error);process.exitCode=1});
