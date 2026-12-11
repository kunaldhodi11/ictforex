'use strict';
/**
 * ICT Forex automatic paper-trade tracker.
 * Runs after the server-side candle recorder in GitHub Actions.
 * Uses strategy functions extracted from institutional-flow.js.
 * No broker connection or order execution.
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
    extract('function attachMtfLiquidityTargets(analysis,mtfBars){', '\nfunction getMarketXray', 'liquidity targets'),
    extract('function getMarketXray(bars){', '\nfunction addXrayEvent', 'market X-ray')
  ].join('\n');
  return new Function(helpers + '\n' + functions + '\nreturn {analyze,applyMtfEntryGate,attachMtfLiquidityTargets,getMarketXray};')();
}
const strategy = buildStrategy();

function toBar(doc) {
  const d=doc.data(), time=Number(d.time);
  const bar={time,openTime:new Date(time*1000).toISOString(),closeTime:new Date((time+60)*1000).toISOString(),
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
function buildAnalysis(bars) {
  const mtfBars={'1m':bars};
  for(const [tf,minutes] of Object.entries(TIMEFRAMES))if(tf!=='1m')mtfBars[tf]=resample(bars,minutes);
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
async function createNewSetups(db,market,bars){
  if(bars.length<500)return 0;
  const latest=bars[bars.length-1],{analysis}=buildAnalysis(bars);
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
        lastProcessedBarTime:Math.floor(Date.parse(setup.time)/1000)-60,
        createdAt:admin.firestore.FieldValue.serverTimestamp(),updatedAt:admin.firestore.FieldValue.serverTimestamp(),
        executionModel:'1m OHLC paper simulation; no broker execution; stop wins same-candle SL/TP ambiguity'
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
        const stopHit=trade.side==='bullish'?bar.low<=stop:bar.high>=stop;
        const hitIndex=targets.findIndex(t=>priceReached(bar,t));
        if(stopHit){exit=stop;exitReason='STOP_LOSS';status='CLOSED';result='LOSS'}
        else if(hitIndex>=0){highestTargetHit=Math.max(highestTargetHit,hitIndex+1);exit=targets[hitIndex];exitReason='TAKE_PROFIT_'+(hitIndex+1);status='CLOSED';result='WIN'}
        if(status==='CLOSED'){exitTime=new Date(bar.time*1000).toISOString();pnlPoints=pnlFor(trade.side,entry,Number(exit));rMultiple=risk>0?pnlPoints/risk:null}
      }
      lastProcessedBarTime=bar.time;if(status==='CLOSED')break;
    }
    await doc.ref.update({status,result,filledAt,exit,exitTime,pnlPoints,rMultiple,highestTargetHit,exitReason,
      lastProcessedBarTime,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    updated++;
  }
  return updated;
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
