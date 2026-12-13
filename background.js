importScripts('parser.js');
const cache = new Map();
const waiting = new Map();
const ttl = 30 * 60 * 1000;
const capacity = 200;
const keyFor = id => 'rm:property:' + id;
const session = chrome.storage.session;
let serial = Promise.resolve();
let lastStart = 0;
let blocked = false;
const maxImageBytes = 8 * 1024 * 1024;
const ocrPending = new Map();
const ocrQueue = [];
let activeScan = null;

// Session storage is memory-only. Never store images, raw page data or OCR text.
// A storage failure must not prevent the in-worker cache from working.
function persist(values) {
  return session?.set(values).catch(() => {});
}
function trimCache() {
  const remove = [];
  for (const [id, item] of cache) {
    if (cache.size <= capacity && Date.now() - item.time < ttl) break;
    cache.delete(id);
    remove.push(keyFor(id));
  }
  if (remove.length) session?.remove(remove).catch(() => {});
}
function cached(id) {
  const entry = cache.get(id);
  if (entry && Date.now() - entry.time < ttl) return entry;
  return null;
}
async function restore() {
  if (!session) return;
  const stored = await session.get(null);
  blocked = stored['rm:blocked'] === true;
  lastStart = Math.min(Date.now(), Number(stored['rm:lastStart']) || 0);
  const rows = Object.entries(stored).filter(([k, v]) =>
    /^rm:property:\d{4,12}$/.test(k) && Number.isFinite(v?.time) && v.result?.data);
  for (const [key, entry] of rows.sort((a,b) => a[1].time - b[1].time)) {
    if (entry.floorplan && !floorplanUrl({floorplans:[{url:entry.floorplan}]})) continue;
    cache.set(key.slice('rm:property:'.length), entry);
  }
  trimCache();
}
const ready = restore().catch(() => {});
function stopRequests() {
  blocked = true;
  persist({'rm:blocked':true});
}

// Decide who gets the next slot when it opens. A queued automatic scan must
// not get in front of a manual scan or the visible card's network request.
const slots = [];
let clockRunning = false;
async function tick() {
  if (clockRunning) return;
  clockRunning = true;
  try {
    while (slots.length) {
      const wait = 1500 - (Date.now() - lastStart);
      if (!blocked && wait > 0) {
        await new Promise(resolve => setTimeout(resolve, wait));
        continue;
      }
      slots.sort((a,b) => b.priority - a.priority);
      const next = slots.shift();
      if (blocked || next.signal?.aborted) { next.resolve(false); continue; }
      lastStart = Date.now();
      persist({'rm:lastStart':lastStart});
      next.resolve(true);
    }
  } finally { clockRunning = false; }
}
function reserveRequest(priority, signal) {
  return new Promise(resolve => {
    slots.push({priority, signal, resolve});
    tick();
  });
}
async function autoEnabled() {
  const settings = await chrome.storage.local.get({ocrEnabled: false});
  return settings.ocrEnabled === true;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.ocrEnabled || changes.ocrEnabled.newValue === true) return;
  for (const job of ocrPending.values()) if (job.automatic) cancelScan(job);
});

let documentTask;
function ensureOcrDocument() {
  if (!documentTask) {
    documentTask = (async () => {
      if (!await chrome.offscreen.hasDocument()) {
        await chrome.offscreen.createDocument({url:'offscreen.html', reasons:['WORKERS'], justification:'Run packaged offline OCR on the floorplan image.'});
      }
    })().finally(() => { documentTask = null; });
  }
  return documentTask;
}
function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
let useDataUrl = false;
async function sendImage(chunks, contentType) {
  const blob = new Blob(chunks, {type:contentType});
  const send = image => chrome.runtime.sendMessage({target:'floorplan-ocr', type:'OCR_IMAGE', image});
  if (!useDataUrl) {
    const answer = await send(blob);
    if (answer?.error !== 'need_data_url') return answer;
    useDataUrl = true;
  }
  // Compatibility path for browsers that still serialize messages as JSON.
  return send('data:' + contentType + ';base64,' + base64(new Uint8Array(await blob.arrayBuffer())));
}

function floorplanUrl(property) {
  if (!Array.isArray(property.floorplans)) return null;
  for (const image of property.floorplans) {
    for (const candidate of [image?.maxSizeUrl, image?.url]) {
      try {
        const url = new URL(candidate);
        if (url.protocol === 'https:' && url.hostname === 'media.rightmove.co.uk' && !url.port && !url.username && !url.password) return url.href;
      } catch { /* invalid or absent URL */ }
    }
  }
  return null;
}
async function readFloorplan(url, signal, automatic = false) {
  if (!url) return {status:'unavailable'};
  if (blocked) return {status:'blocked'};
  // Initialise locally while the request is waiting for its network slot.
  const prepared = ensureOcrDocument().then(() => {
    if (!signal.aborted) chrome.runtime.sendMessage({target:'floorplan-ocr', type:'OCR_WARMUP'}).catch(() => {});
    return true;
  }, () => false);
  if (!await reserveRequest(automatic ? 0 : 2, signal)) return {status:blocked ? 'blocked' : 'cancelled'};
  if (blocked) return {status:'blocked'};
  if (signal?.aborted) throw new Error('cancelled');
  if (activeScan) activeScan.started = true;
  let response;
  try { response = await fetch(url, {credentials:'omit', redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(20000)])}); }
  catch { if (signal?.aborted) throw new Error('cancelled'); return {status:'download_failed'}; }
  if (response.status === 403 || response.status === 429) { stopRequests(); return {status:'blocked'}; }
  const finalUrl = new URL(response.url);
  if (!response.ok || finalUrl.protocol !== 'https:' || finalUrl.hostname !== 'media.rightmove.co.uk' || finalUrl.port || finalUrl.username || finalUrl.password) return {status:'download_failed'};
  const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!['image/jpeg','image/png','image/gif','image/webp'].includes(contentType) || Number(response.headers.get('content-length')) > maxImageBytes) return {status:'image_unsupported'};
  const reader = response.body?.getReader();
  if (!reader) return {status:'download_failed'};
  const chunks = []; let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > maxImageBytes) { await reader.cancel(); return {status:'image_unsupported'}; }
      chunks.push(value);
    }
  } catch { if (signal?.aborted) throw new Error('cancelled'); return {status:'download_failed'}; }
  if (!length) return {status:'download_failed'};
  if (!await prepared) return {status:'engine_error'};
  if (signal.aborted) return {status:'cancelled'};
  let answer;
  try { answer = await sendImage(chunks, contentType); }
  catch { return {status:'engine_error'}; }
  if (answer?.error === 'image_invalid') return {status:'image_unsupported'};
  if (answer?.error || typeof answer?.text !== 'string') return {status:'engine_error'};
  const result = readFloorplanText(answer.text);
  if (result.status !== 'ok' && answer.text) {
    // Return only short, relevant lines to the requesting card. No cache.
    const lines = answer.text.slice(0,100000).split(/\r?\n/);
    const relevant = /(?:\b(?:area|gia|nia|gifa|incl(?:uding)?|excl(?:uding)?)\b|\d\s*(?:sq|(?:ft|m)[²2?]))/i;
    const excerpts = lines.filter((line,i) => relevant.test(line) ||
      (/\d/.test(line) && /\barea\b/i.test(lines[i-1] || '')));
    if (excerpts.length) result.excerpt = excerpts.slice(0,8).map(s=>s.trim().slice(0,160)).join('\n');
  }
  return result;
}

async function load(id, signal) {
  if (blocked) return {error:'blocked'};
  if (!await reserveRequest(1, signal)) return {error:blocked ? 'blocked' : 'cancelled'};
  if (signal.aborted) return {error:'cancelled'};
  waiting.get(id).started = true;
  if (blocked) return {error:'blocked'};
  const url = `https://www.rightmove.co.uk/properties/${id}`;
  try {
    const response = await fetch(url, { credentials:'omit', redirect:'follow', signal: AbortSignal.timeout(15000) });
    if (response.status === 403 || response.status === 429) { stopRequests(); return {error:'blocked'}; }
    if (!response.ok || !new RegExp(`^https://www\\.rightmove\\.co\\.uk/properties/${id}/?(?:[?#].*)?$`).test(response.url)) return {error:'unavailable'};
    const html = await response.text();
    const model = readModel(html);
    const property = model?.propertyData;
    if (!property || String(property.id) !== id) return {error:'unreadable'};
    const data = parseProperty(property);
    if (data.size) data.size = toMetricArea(data.size);
    const floorplan = (!data.size || data.size === 'Ask agent') ? floorplanUrl(property) : null;
    const result = {data, hasFloorplan: !!floorplan};
    const entry = {time:Date.now(), result, floorplan};
    cache.delete(id);
    cache.set(id, entry);
    trimCache();
    await persist({[keyFor(id)]:entry});
    return result;
  } catch { return {error:'unavailable'}; }
}

// Cache hits never join the network queue. Concurrent views of the same
// listing (including duplicate cards) share the request.
async function requestProperty(id, client) {
  await ready;
  const entry = cached(id);
  if (entry) return entry.result;
  if (blocked) return {error:'blocked'};
  let pending = waiting.get(id);
  if (!pending) {
    pending = {clients:new Set(), controller:new AbortController()};
    const signal = pending.controller.signal;
    pending.task = serial.then(() => signal.aborted ? {error:'cancelled'} : load(id, signal))
      .catch(() => ({error:blocked ? 'blocked' : 'unavailable'}))
      .finally(() => { if (waiting.get(id) === pending) waiting.delete(id); });
    serial = pending.task;
    waiting.set(id, pending);
  }
  pending.clients.add(client);
  return pending.task;
}
async function cancelProperty(id, client) {
  await ready;
  const pending = waiting.get(id);
  if (!pending || !pending.clients.delete(client) || pending.clients.size || pending.started) return;
  waiting.delete(id);
  pending.controller.abort();
}

function formatRecognition(value) {
  if (value.status !== 'ok') return value;
  if (value.garageAreas) {
    const a = value.garageAreas;
    const exclusions = 'excluding ' + a.excludedStructure + (a.restrictedHeadHeight ? ' and restricted head height' : '');
    return {status:'ok', size:'≈ ' + a.excluding + ' (' + exclusions + '; floorplan OCR)'};
  }
  const metric = toMetricArea(value.area);
  return metric ? {status:'ok', size:(metric.startsWith('≈') ? metric : '≈ ' + metric) + ' (floorplan OCR)'} : {status:'no_area'};
}

function cancelScan(job) {
  job.controller.abort();
  ocrPending.delete(job.id);
  const i = ocrQueue.indexOf(job);
  if (i !== -1) ocrQueue.splice(i, 1);
  job.resolve({status:'cancelled'});
}
async function cancelAutomatic(id, client) {
  await ready;
  const job = ocrPending.get(id);
  // A scan already downloading or running may finish and populate the cache.
  // Only the explicit toolbar switch aborts an in-flight automatic download.
  if (job?.automatic && job.clients.delete(client) && !job.clients.size && !job.started) cancelScan(job);
}

async function scan(job) {
  const {id, controller:{signal}} = job;
  if ((job.automatic && !await autoEnabled()) || signal.aborted) return {status:'cancelled'};
  // A card can outlive the service worker or its cached floorplan URL.
  const details = await requestProperty(id);
  if (details.ocrSize) return {status:'ok', size:details.ocrSize};
  if (blocked || details.error === 'blocked') return {status:'blocked'};
  const entry = cached(id);
  if (!entry?.floorplan) return {status:'unavailable'};
  if (signal.aborted) return {status:'cancelled'};
  const value = await readFloorplan(entry.floorplan, signal, job.automatic);
  if (signal.aborted || (job.automatic && !await autoEnabled())) return {status:'cancelled'};
  const result = formatRecognition(value);
  if (result.status === 'ok' && cached(id) === entry) {
    // Tie successful OCR to the same listing and expiry as its source URL.
    entry.result = {...entry.result, ocrSize:result.size};
    await persist({[keyFor(id)]:entry});
  }
  return result;
}
async function queueOcr(id, automatic, client) {
  await ready;
  const known = cached(id)?.result.ocrSize;
  if (known) return {status:'ok', size:known};
  if (blocked) return {status:'blocked'};
  const existing = ocrPending.get(id);
  if (existing) {
    existing.clients.add(client);
    if (!automatic && existing.automatic) {
      existing.automatic = false;
      const index = ocrQueue.indexOf(existing);
      if (index !== -1) ocrQueue.unshift(...ocrQueue.splice(index, 1));
    }
    return existing.task;
  }
  if (ocrQueue.length >= 30) return {status:'busy'};
  let resolve;
  const task = new Promise(r => { resolve = r; });
  const job = {id, automatic, resolve, task, clients:new Set([client]), controller:new AbortController()};
  ocrPending.set(id, job);
  if (automatic) ocrQueue.push(job); else ocrQueue.unshift(job);
  runOcrQueue();
  return task;
}
async function runOcrQueue() {
  if (activeScan) return;
  while (ocrQueue.length) {
    const job = activeScan = ocrQueue.shift();
    try { job.resolve(await scan(job)); }
    catch {
      job.resolve({status:job.controller.signal.aborted ? 'cancelled' : blocked ? 'blocked' : 'download_failed'});
    } finally {
      activeScan = null;
      if (ocrPending.get(job.id) === job) ocrPending.delete(job.id);
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!['GET_PROPERTY', 'CANCEL_PROPERTY', 'GET_FLOORPLAN', 'CANCEL_AUTO'].includes(message?.type) || !/^\d{4,12}$/.test(message.id || '')) return;
  try { if (new URL(sender.tab?.url).origin !== 'https://www.rightmove.co.uk') return; } catch { return; }
  const id = String(message.id);
  const client = message.requestId ? [sender.tab.id, sender.documentId, message.requestId].join(':') : undefined;
  if (message.type === 'GET_FLOORPLAN') {
    queueOcr(id, message.automatic === true, client).then(respond, () => respond({status:'unavailable'}));
  } else if (message.type === 'CANCEL_AUTO') {
    if (!client) return;
    cancelAutomatic(id, client).then(() => respond({ok:true}));
  } else if (message.type === 'CANCEL_PROPERTY') {
    if (!client) return;
    cancelProperty(id, client).then(() => respond({ok:true}));
  } else {
    requestProperty(id, client).then(respond, () => respond({error:'unavailable'}));
  }
  return true;
});
