'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../background.js', 'utf8');
const parser = require('../parser.js');
const flush = () => new Promise(resolve => setImmediate(resolve));
const media = 'https://media.rightmove.co.uk/plan.png';
function harness(store={}, opts={}) {
  let listener, changed, enabled = false, now = 10_000;
  const events = [], timers = [], sent = [];
  const chrome = {
    storage: {
      session: {
        get:async()=>structuredClone(store),
        set:async values=>{Object.assign(store, structuredClone(values));},
        remove:async keys=>{for (const key of keys) delete store[key];}
      },
      local: {get:async()=>({ocrEnabled:enabled})}, onChanged: {addListener(fn){changed=fn;}}
    },
    offscreen: {hasDocument:async()=>true},
    runtime: {
      onMessage: {addListener(fn){listener=fn;}},
      sendMessage:async message=>{
        sent.push(message);
        if (message.type === 'OCR_WARMUP') return {ready:true};
        if (opts.json && message.image instanceof Blob) return {error:'need_data_url'};
        return {text:opts.ocr ?? 'Total floor area 52.7 m? (567 sq.ft.) approx'};
      }
    }
  };
  const context = vm.createContext({
    ...parser, chrome, Blob, Uint8Array, URL, AbortController, AbortSignal, btoa,
    Date:class extends Date { static now() {return now;} },
    importScripts(){},
    setTimeout(fn,ms){timers.push({fn,ms});},
    fetch:async url=>{
      events.push({url,now});
      if (opts.status) return {status:opts.status,url,ok:false};
      if (url===media) return {
        status:200,ok:true,url,headers:{get:name=>name==='content-type'?'image/png':null},
        body:new Blob([new Uint8Array([1,2,3])]).stream()
      };
      const id = url.split('/').pop();
      return {status:200,ok:true,url,text:async()=>'window.PAGE_MODEL = '+JSON.stringify({propertyData:{
        id, livingCosts:{councilTaxBand:'C'},floorplans:[{url:media}],infoReelItems:[{type:'SIZE',primaryText:'Ask agent'}]
      }})};
    }
  });
  vm.runInContext(source,context);
  const sender = {tab:{id:7,url:'https://www.rightmove.co.uk/property-for-sale/find.html'},documentId:'a'};
  const send=(type,id,requestId=1,automatic=false)=>new Promise(resolve=>{
    assert.equal(listener({type,id,requestId,automatic},sender,resolve),true);
  });
  return {
    send, events, sent,
    enable(v){enabled=v;changed({ocrEnabled:{newValue:v}},'local');},
    advance(ms){now+=ms;},
    async tick(){
      await flush();
      assert.ok(timers.length, 'expected a pending network request');
      const timer=timers.shift();now+=timer.ms;timer.fn();
      await flush();
    }
  };
}
async function tests(){
  const store={};
  const h=harness(store);
  const details=await h.send('GET_PROPERTY','1000');
  assert.equal(details.data.tax,'Band C');
  assert.equal(h.sent.length,0);
  assert.equal((await h.send('GET_FLOORPLAN','1000',1,true)).status,'cancelled');
  assert.equal(h.events.length,1);
  const slow=h.send('GET_PROPERTY','1001');
  const same=h.send('GET_PROPERTY','1001',2);
  const hit=await h.send('GET_PROPERTY','1000');
  assert.equal(hit.data.tax,'Band C');
  assert.equal(h.events.length,1);
  await h.send('CANCEL_PROPERTY','1001');
  await h.tick();await Promise.all([slow,same]);
  assert.equal(h.events.length,2);
  const skipped=h.send('GET_PROPERTY','1002');
  await h.send('CANCEL_PROPERTY','1002');
  const scan=h.send('GET_FLOORPLAN','1000');
  await h.tick();
  assert.equal((await skipped).error,'cancelled');
  assert.match((await scan).size,/52\.7 sq m/);
  assert.equal(h.events.length,3);
  assert.equal(h.events.at(-1).url,media);
  assert.ok(h.sent.at(-1).image instanceof Blob);
  assert.equal((await h.send('GET_PROPERTY','1000')).ocrSize,(await scan).size);
  assert.equal((await h.send('GET_FLOORPLAN','1000')).size,(await scan).size);
  assert.equal(h.events.length,3);
  assert.ok(!JSON.stringify(store).includes('567 sq.ft.'));
  for (let i=1;i<h.events.length;i++) assert.ok(h.events[i].now-h.events[i-1].now>=1500);

  const resumed=harness(store);
  assert.equal((await resumed.send('GET_PROPERTY','1000')).ocrSize,(await scan).size);
  assert.equal(resumed.events.length,0);
  resumed.advance(31*60*1000);
  assert.equal((await resumed.send('GET_PROPERTY','1000')).ocrSize,undefined);
  assert.equal(resumed.events.length,1);

  const json=harness({},{json:true,ocr:'No readable total'});
  await json.send('GET_PROPERTY','1111');
  for(let i=0;i<2;i++){
    const retry=json.send('GET_FLOORPLAN','1111');await json.tick();
    assert.equal((await retry).status,'no_area');
    assert.equal(json.sent.at(-1).image,'data:image/png;base64,AQID');
  }
  assert.equal(json.events.length,3);
  assert.equal(json.sent.filter(m=>m.image instanceof Blob).length,1);

  const c=harness();c.enable(true);
  await c.send('GET_PROPERTY','3000');
  const automatic=c.send('GET_FLOORPLAN','3000',5,true);
  await flush();
  await c.send('CANCEL_AUTO','3000',5);
  assert.equal((await automatic).status,'cancelled');
  await c.tick();
  assert.equal(c.events.length,1);
  const off=c.send('GET_FLOORPLAN','3000',6,true);
  c.enable(false);
  assert.equal((await off).status,'cancelled');

  for (const status of [403,429]) {
    const storage={};
    const blocked=harness(storage,{status});
    const [one,two]=await Promise.all([blocked.send('GET_PROPERTY','3333'),blocked.send('GET_PROPERTY','4444')]);
    assert.equal(one.error,'blocked');assert.equal(two.error,'blocked');
    assert.equal(blocked.events.length,1);
    const restart=harness(storage);
    assert.equal((await restart.send('GET_PROPERTY','5555')).error,'blocked');
    assert.equal(restart.events.length,0);
  }
  console.log('Cache, cancellation, OCR transport, rate and blocking tests passed');
}
const timeout=setTimeout(()=>{ console.error('Test did not settle'); process.exitCode=1; },3000);
tests().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clearTimeout(timeout));
