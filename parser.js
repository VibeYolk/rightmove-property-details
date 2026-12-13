/* Extract only fields attributable to the property, and never execute page scripts. */
function decodeModel(model) {
  if (!model || model.encoding !== 'on' || typeof model.data !== 'string') return model;
  const table = JSON.parse(model.data), seen = new Map();
  function get(i) {
    if (!Number.isInteger(i) || i < 0 || i >= table.length) return null;
    if (seen.has(i)) return seen.get(i);
    const val = table[i];
    if (!val || typeof val !== 'object') return val;
    const out = Array.isArray(val) ? [] : {}; seen.set(i, out);
    if (Array.isArray(val)) val.forEach(v => out.push(get(v)));
    else for (const [k,v] of Object.entries(val)) out[k] = get(v);
    return out;
  }
  return get(0);
}
function readModel(html) {
  const m = /(?:window\.)?(?:__?)?PAGE_MODEL\s*=\s*/.exec(html);
  if (!m) return null;
  let start = html.indexOf('{', m.index + m[0].length), depth = 0, inString = false, escape = false;
  if (start < 0) return null;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return decodeModel(JSON.parse(html.slice(start, i + 1))); } catch { return null; }
    }
  }
  return null;
}
function plain(value) {
  return String(value || '').replace(/<br\s*\/?\s*>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi,' ').replace(/&pound;|&#163;|&#xA3;/gi,'£').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
}
function parseTenure(p) {
  function normalise(value) {
    if (typeof value !== 'string') return null;
    const clean = value.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLowerCase();
    const recognised = {
      'freehold': 'Freehold', 'leasehold': 'Leasehold',
      'share of freehold': 'Share of freehold', 'share freehold': 'Share of freehold',
      'commonhold': 'Commonhold', 'feuhold': 'Feuhold',
      'ask agent': 'Ask agent', 'ask the agent': 'Ask agent'
    };
    return recognised[clean] || null;
  }
  const model = p.tenure && typeof p.tenure === 'object' ? p.tenure : {};
  const candidates = [typeof p.tenure === 'string' ? p.tenure : null,
    model.tenureType, model.type, model.displayValue, p.tenureType];
  for (const group of [p.infoReelItems, p.propertyDetailsInfo?.content]) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      if (/^tenure$/i.test(item?.type || item?.title || '')) candidates.push(item.primaryText || item.value);
    }
  }
  candidates.push(p.tenureInfo?.title);
  for (const candidate of candidates) {
    const value = normalise(candidate);
    if (value) return value;
  }
  return null;
}
function parseProperty(p) {
  const costs = p.livingCosts || {}, tenure = p.tenure || {};
  const unknown = value => typeof value === 'string' && /^ask\s+(?:the\s+)?agent$/i.test(value.trim());
  let tax = typeof costs.councilTaxBand === 'string' && /^[A-I]$/i.test(costs.councilTaxBand.trim()) ? 'Band ' + costs.councilTaxBand.trim().toUpperCase() : (unknown(costs.councilTaxBand) ? 'Ask agent' : null);
  let ground = null, service = null, lease = null, size = null;
  function annualAmount(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return `£${value.toLocaleString('en-GB')} per year`;
    if (typeof value === 'string' && /^£?\s*[\d,]+(?:\.\d{1,2})?$/.test(value.trim())) return `${value.trim().startsWith('£') ? '' : '£'}${value.trim()} per year`;
    if (unknown(value)) return 'Ask agent';
    return null;
  }
  ground = annualAmount(costs.annualGroundRent ?? tenure.annualGroundRent ?? p.annualGroundRent);
  service = annualAmount(costs.annualServiceCharge ?? tenure.annualServiceCharge ?? p.annualServiceCharge);
  const years = tenure.yearsRemainingOnLease ?? p.yearsRemainingOnLease;
  if ((typeof years === 'number' && Number.isFinite(years) && years >= 0) || (typeof years === 'string' && /^\d+(?:\.\d+)?$/.test(years.trim()))) lease = `${years} years left`;
  else if (typeof years === 'string' && /^\d+(?:\.\d+)?\s+years?\s+(?:left|remaining)$/i.test(years.trim())) lease = years.trim();
  else if (unknown(years)) lease = 'Ask agent';
  const area = /\b([\d,]+(?:\.\d+)?)\s*(sq\.?\s*(?:ft|feet|m(?:et(?:re|er)s?)?)\.?|square\s*(?:feet|foot|metres?|meters?)|sqft|sqm|m(?:²|\^?2)|ft(?:²|\^?2))(?!\w)/i;
  const rangeArea = /\b([\d,]+(?:\.\d+)?)\s*(?:-|–|to)\s*([\d,]+(?:\.\d+)?)\s*(sq\.?\s*(?:ft|feet|m(?:et(?:re|er)s?)?)\.?|square\s*(?:feet|foot|metres?|meters?)|sqft|sqm|m(?:²|\^?2)|ft(?:²|\^?2))(?!\w)/i;
  // Some page models include the same information as display-ready labelled entries.
  for (const item of Array.isArray(p.tenureInfo?.content) ? p.tenureInfo.content : []) {
    const value = typeof item?.value === 'string' ? plain(item.value) : '';
    if (item.type === 'groundRent' && !ground && /^(?:£\s*[\d,]+(?:\.\d{1,2})?(?:\s+(?:per\s+(?:year|annum|month)|p\.?a\.?|p\.?m\.?|pcm))?|ask\s+(?:the\s+)?agent|(?:a\s+)?peppercorn|nil|zero)$/i.test(value)) ground = value;
    if (item.type === 'annualServiceCharge' && !service && /^(?:£\s*[\d,]+(?:\.\d{1,2})?(?:\s+(?:per\s+(?:year|annum|month)|p\.?a\.?|p\.?m\.?|pcm))?|ask\s+(?:the\s+)?agent|nil|zero)$/i.test(value)) service = value;
    if (item.type === 'lengthOfLease' && !lease && /^(?:\d+(?:\.\d+)?\s+years?\s+(?:left|remaining)|ask\s+(?:the\s+)?agent)$/i.test(value)) lease = value;
  }
  for (const item of Array.isArray(p.councilTaxInfo?.content) ? p.councilTaxInfo.content : []) {
    const value = typeof item?.value === 'string' ? plain(item.value) : '';
    if (item.type === 'councilTaxBand' && !tax && /^(?:band:?\s*)?([A-I])$/i.test(value)) tax = 'Band ' + value.match(/([A-I])$/i)[1].toUpperCase();
    else if (item.type === 'councilTaxBand' && !tax && unknown(value)) tax = 'Ask agent';
  }
  const sizeItems = [...(Array.isArray(p.infoReelItems) ? p.infoReelItems : []), ...(Array.isArray(p.propertyDetailsInfo?.content) ? p.propertyDetailsInfo.content : [])];
  for (const item of sizeItems) {
    if (!/^size$/i.test(item?.type || item?.title || '')) continue;
    const value = plain(item.primaryText || item.value || '');
    const match = value.match(rangeArea) || value.match(area);
    if (match) {
      const secondary = plain(item.secondaryText || '');
      const second = secondary.match(rangeArea) || secondary.match(area);
      const approximate = /(?:\bapprox(?:imately|imate)?\.?|\bcirca|≈|~)\s*$/i;
      const firstText = (approximate.test(value.slice(0, match.index)) ? '≈ ' : '') + match[0];
      const secondText = second ? (approximate.test(secondary.slice(0, second.index)) ? '≈ ' : '') + second[0] : '';
      size = firstText + (second && second[0].toLowerCase() !== match[0].toLowerCase() ? ' / ' + secondText : '');
      break;
    }
    if (unknown(value)) size = 'Ask agent';
  }
  const values = Array.isArray(p.sizings) ? p.sizings : [];
  const areaParts = [];
  const addAreas = value => {
    let text = plain(value);
    const storeArea = match => {
      const part = match[0];
      const isImperial = /(?:ft|feet|foot|ft(?:²|\^?2))\.?$/i.test(part);
      const approximate = /(?:\bapprox(?:imately|imate)?\.?|\bcirca|≈|~)\s*$/i.test(text.slice(0, match.index));
      if (!areaParts.some(entry => entry.imperial === isImperial)) areaParts.push({text: (approximate ? '≈ ' : '') + part, imperial: isImperial});
    };
    const ranges = [...text.matchAll(new RegExp(rangeArea.source, 'ig'))];
    for (const match of ranges) storeArea(match);
    text = text.replace(new RegExp(rangeArea.source, 'ig'), ' ');
    for (const match of text.matchAll(new RegExp(area.source, 'ig'))) storeArea(match);
  };
  if (size && size !== 'Ask agent') addAreas(size);
  for (const item of values) {
    const s = typeof item === 'string' ? item : [item?.displaySize, item?.displayValue, item?.size, item?.unit].filter(v=>v != null).join(' ');
    addAreas(s);
    if (item && typeof item === 'object') {
      const unit = typeof item.unit === 'string' ? item.unit.trim().toLowerCase() : '';
      const imperial = /^(?:sq\.?\s*ft\.?|sqft|square\s*feet|ft(?:²|\^?2))$/i.test(unit);
      const metric = /^(?:sq\.?\s*m\.?|sqm|square\s*(?:metres?|meters?)|m(?:²|\^?2))$/i.test(unit);
      const min = Number(item.minimumSize), max = Number(item.maximumSize);
      if ((imperial || metric) && item.minimumSize != null && item.maximumSize != null &&
          Number.isFinite(min) && Number.isFinite(max) && min > 0 && max >= min &&
          !areaParts.some(entry => entry.imperial === imperial)) {
        areaParts.push({text: `${min === max ? min : `${min} - ${max}`} ${unit}`, imperial});
      }
    }
  }
  if (areaParts.length) size = areaParts.map(part => part.text).join(' / ');
  const features = Array.isArray(p.keyFeatures) ? p.keyFeatures.map(plain) : [];
  const description = plain(p.text?.description);
  for (const s of features) {
    const m = s.match(area);
    if ((!size || size === 'Ask agent') && m && (!/\b(bedroom|reception|garden|balcony|terrace|kitchen|living room)\b/i.test(s) || /\b(total|overall|internal|property|floor area)\b/i.test(s))) size = (/(?:\bapprox(?:imately|imate)?\.?|\bcirca|≈|~)\s*$/i.test(s.slice(0, m.index)) ? '≈ ' : '') + m[0];
  }
  const all = [...features, description];
  for (const s of all) {
    if (!tax) { const m = s.match(/\bcouncil\s*tax\s*(?:band(?:ing)?\s*)?[:\-]?\s*([A-I])\b/i); if (m) tax = 'Band ' + m[1].toUpperCase(); }
    const valueAfterLabel = label => {
      const m = s.match(new RegExp('\\b' + label + '\\s*(?:is\\s+|of\\s+|:|[-–])?\\s*(£\\s*[\\d,]+(?:\\.\\d{1,2})?(?:\\s*(?:per\\s+(?:annum|year|month)|p\\.?a\\.?|p\\.?m\\.?|pcm|annually|yearly|monthly))?|(?:a\\s+)?peppercorn|nil|zero|ask\\s+(?:the\\s+)?agent)\\b', 'i'));
      return m ? m[1].trim().replace(/\s+/g, ' ') : null;
    };
    if (!ground || ground === 'Ask agent') ground = valueAfterLabel('ground\\s+rent') || ground;
    if (!service || service === 'Ask agent') service = valueAfterLabel('(?:annual\\s+)?service\\s+charges?') || service;
    if (!lease || lease === 'Ask agent') {
      const m = s.match(/\b(?:lease\s+(?:length|remaining)|remaining\s+lease|length\s+of\s+lease)\s*(?:is\s+|of\s+|:|[-–])?\s*(\d+\s+years?\s*(?:left|remaining)?|ask\s+(?:the\s+)?agent)\b/i) || s.match(/\b(\d+)\s+years?\s+(?:left|remaining)\s+on\s+(?:the\s+)?lease\b/i);
      if (m) lease = /^\d+$/.test(m[1]) ? `${m[1]} years left` : m[1].trim();
    }
    if (!size || size === 'Ask agent') {
      const m = s.match(/(?:total\s+(?:floor\s+)?area|overall\s+(?:floor\s+)?area|internal\s+(?:floor\s+)?area|floor\s+area|property\s+(?:size|area))\s*(?:of\s*)?[:\-]?\s*(?:approximately\s*|approx\.?\s*|circa\s*)?([\d,]+(?:\.\d+)?\s*(?:sq\.?\s*(?:ft|feet|m)\.?|square\s*(?:feet|foot|metres?|meters?)|sqft|sqm|m²|ft²))/i);
      if (m) size = (/\b(?:approximately|approx\.?|circa)\b/i.test(m[0]) ? '≈ ' : '') + m[1].trim();
    }
  }
  return { size, tax, ground, service, lease, tenureType: parseTenure(p) };
}
// Display the supplied metric measurement when available; otherwise convert
// square feet and explicitly mark the result as approximate.
function toMetricArea(size) {
  if (typeof size !== 'string' || !size.trim()) return size;
  if (/^ask\s+(?:the\s+)?agent$/i.test(size.trim())) return 'Ask agent';
  const numeric = '(\\d[\\d,]*(?:\\.\\d+)?)';
  const range = numeric + '(?:\\s*(?:-|–|to)\\s*' + numeric + ')?';
  const metric = new RegExp('\\b' + range + '\\s*(?:sq\\.?\\s*m(?:et(?:re|er)s?)?\\.?|square\\s*(?:metres?|meters?)|m(?:²|\\^?2))(?!\\w)', 'i');
  const imperial = new RegExp('\\b' + range + '\\s*(?:sq\\.?\\s*(?:ft|feet)\\.?|square\\s*(?:feet|foot)|ft(?:²|\\^?2))(?!\\w)', 'i');
  const match = size.match(metric) || size.match(imperial);
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ''));
  const end = match[2] ? Number(match[2].replace(/,/g, '')) : null;
  if (!Number.isFinite(value) || value <= 0) return null;
  if (end !== null && (!Number.isFinite(end) || end < value)) return null;
  if (metric.test(match[0])) {
    const approx = /(?:\bapprox(?:imately|imate)?\.?|\bcirca|≈|~)\s*$/i.test(size.slice(0, match.index));
    return `${approx ? '≈ ' : ''}${match[1]}${match[2] ? `–${match[2]}` : ''} sq m`;
  }
  return `≈ ${(value * 0.09290304).toFixed(1)}${end !== null ? `–${(end * 0.09290304).toFixed(1)}` : ''} sq m`;
}
// Floorplan OCR. Keep line boundaries until the link between a label,
// a measurement and its qualifiers is clear. No room or floor summation.
const measureRE = /(?<![\d.,])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)\s*(sq\.?\s*(?:ft|feet|foot|m(?:et(?:re|er)s?)?)\.?|square\s*(?:feet|foot|metres?|meters?)|(?:m|ft)\s*(?:²|\^?2)|m\?)(?!\w)/gi;
const wholeRE = /\b(?:floor\s*(?:plan\s+)?area|(?:internal|living|usable|habitable|total|overall|residential|approx(?:imate(?:ly)?)?\.?|property|house|apartment|flat) area|(?:property|internal) size|main (?:house|dwelling)|GIA|NIA|GIFA|GFA|floor\s*space)\b/i;
const approxRE = /^(?:approx(?:imate(?:ly)?)?\.?|circa|~|≈)\s*[:=-]?\s*$/i;
const roomRE = /\b(?:bedrooms?|bathrooms?|kitchen|reception|dining|living room|lounge|room|study|hallway|utility|ensuite|en suite|plot|land|site|external|garden|patio|balcony|terrace|roof|loft|carport|parking|storage|studio room|conservatory|cellar|shed|annex(?:e)?|first floor|ground floor|second floor|third floor|fourth floor|lower floor|upper floor|mezzanine|basement|level \d+|\d+(?:st|nd|rd|th) floor|floor \d+)\b/i;
const structureRE = /\b(garages?|outbuildings?|balcon(?:y|ies)|terraces?|gardens?|patios?|lofts?|carports?|sheds?|annex(?:e)?s?|external storage|restricted head height|limited head height|reduced head height)\b/ig;
const qualifierRE = /\b(including|inclusive of|incl|inc|excluding|exclusive of|excl|exc|without|plus|with)\b/i;

function planLines(text) {
  const lines = text.replace(/\r\n?/g,'\n').replace(/[‐‑‒–—−]/g,'-')
    .replace(/[\u00a0\u202f]/g,' ').replace(/㎡/g,'m²')
    .replace(/\b(\d{1,3}) +(\d{3})(?=\s*(?:sq|ft[²2]))/ig,'$1,$2')
    .replace(/(\d) *([.,]) *(\d{1,2})(?=\s*(?:sq|m[²2]|ft[²2]))/ig,'$1$2$3')
    .replace(/\bsq\.?\s*(?:mtrs?|mts?)\.?\b/ig,'sq m')
    .replace(/\b(?:sq\.?\s*foot)\b/ig,'sq ft')
    .replace(/\b(m|ft)\s+(?=²|\^?2\b)/ig,'$1')
    .replace(/\b([gn])\.\s*i\.\s*(f\.?\s*)?a\.?/ig,(_,first,f)=>first+'I'+(f?'F':'')+'A')
    .replace(/\bsq(?:uare)?\s*\.?\s*\n\s*(?=(?:ft|m|feet|metres?)\b)/ig, 'sq ')
    .replace(/(\d)\s*\n\s*(?=(?:sq\.?|square|m²|ft²))/ig,'$1 ')
    .split('\n').map(s => s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const rows = [];
  for (const line of lines) {
    const prev = rows.at(-1) || '';
    const has = s => !!s.match(measureRE);
    const clean = line.replace(/^[\s(\[]+/,'');
    const modifier = /^(?:excl(?:uding)?|incl(?:uding)?|without|inc|exc|inclusive of|exclusive of)\b/i.test(clean);
    const unitContinuation = /^[\s(/=|:\[-]*\d/.test(line) && has(line) && !wholeRE.test(line);
    const heading = wholeRE.test(prev) || approxRE.test(prev) || /\b(?:garage|outbuilding) area\b/i.test(prev);
    if (prev.length < 400 && (
      (heading && modifier && !wholeRE.test(line)) ||
      (heading && unitContinuation && (!has(prev) || prev.match(measureRE).length === 1)) ||
      (!has(prev) && /(?:gross|internal|total|approx\.?|floor|including|excluding)$/i.test(prev) &&
        /^(?:internal|floor|area|garage|outbuilding|plan|gross)\b/i.test(line))
    )) rows[rows.length - 1] += ' ' + line;
    else rows.push(line);
  }
  return rows;
}

function measurements(line) {
  const parts = Array.from(line.matchAll(measureRE), m => {
    const unit = m[2].replace(/\s+/g,' ');
    const number = m[1].replace(/,(\d{1,2})$/,'.$1');
    return {start:m.index, end:m.index+m[0].length, text:number+' '+unit,
      value:Number(number.replace(/,/g,'')), metric:!/(?:ft|feet|foot)/i.test(unit), uncertain:/\?/.test(unit)};
  });
  if (!parts.length) return null;
  const [a,b] = parts;
  const invalid = {error:'unit_conflict'};
  if (parts.length > 2 || parts.some(p => !Number.isFinite(p.value) || p.value <= 0 ||
    p === a && /[\d.,]\s*$/.test(line.slice(0,p.start).replace(/(?:approx|circa)\.\s*$/i,'')) ||
    /[a-z]$/i.test(line.slice(0,p.start)))) return invalid;
  if (b) {
    const gap = line.slice(a.end,b.start);
    if (!/^[\s,;:/=()[\]|~≈-]*$/.test(gap)) return {error:'ambiguous_area'};
    if (a.metric === b.metric) return invalid;
    const ratio = a.metric ? b.value/a.value : a.value/b.value;
    if (Math.abs(ratio - 10.7639) > 0.3) return invalid;
  } else if (a.uncertain) return invalid;
  const raw = parts.map(p=>p.text.replace(/m\?/i,'m²')).join(' / ');
  const metric = toMetricArea(raw)?.replace(/^≈\s*/, '');
  if (!metric) return invalid;
  return {raw, metric, amount:parseFloat(metric.replace(/,/g,'')),
    prefix:line.slice(0,a.start).trim(), suffix:line.slice(parts.at(-1).end).trim()};
}

function qualifier(line) {
  if (/\b(?:not|never)\s+(?:incl|excl|with)/i.test(line)) return {error:'unclear_scope'};
  const marker = qualifierRE.exec(line);
  if (!marker) return null;
  const tail = line.slice(marker.index + marker[0].length);
  const items = Array.from(tail.matchAll(structureRE), m => m[1].toLowerCase()
    .replace(/^(garage|outbuilding|garden|patio|terrace|loft|carport|shed)s$/, '$1')
    .replace(/^balconies$/, 'balcony').replace(/^(?:limited|reduced) head height$/, 'restricted head height'));
  // Do not discard an unfamiliar exclusion or attach it to the wrong total.
  const residue = tail.replace(wholeRE,' ').replace(measureRE,' ').replace(structureRE,' ')
    .replace(/\b(?:the|and|of|approx(?:imately)?|circa)\b/ig,'').replace(/[\s.,:=~≈/()[\]&|-]/g,'');
  if (!items.length || residue) return {error:'unclear_scope'};
  const restricted = items.includes('restricted head height');
  const structures = items.filter(item => item !== 'restricted head height');
  if (structures.length > 1) return {error:'unclear_scope'};
  return {kind:/^(?:ex|without)/i.test(marker[1]) ? 'exclusive' : 'inclusive',
    name:structures.join(' and ') || 'restricted head height', restricted:restricted && !!structures.length,
    signature:items.sort().join('|'), base:line.slice(0,marker.index)};
}

function classifyLine(line, previous, next) {
  const label = wholeRE.test(line);
  const value = measurements(line);
  if (!value) return qualifierRE.test(line) && line.match(structureRE)
    ? {error:'unclear_scope'} : null;
  const nearby = /^(?:bedroom|bathroom|reception|living room|kitchen|garden|garage|terrace|balcony|loft|outbuilding|ground floor|first floor|second floor|basement|\d+(?:st|nd|rd|th) floor|floor \d+)(?: \d+)?\s*[:.-]?$/i;
  const approx = !label && value.prefix && approxRE.test(value.prefix);
  const modifier = qualifier(line);
  if (modifier?.error && label) return {error:modifier.error};
  const base = modifier?.base ?? line;
  const extra = Array.from(base.matchAll(structureRE));
  if (extra.length) {
    if (extra.length !== 1 || modifier || (label && !/\barea of (?:the )?(?:garage|outbuilding|balcony|terrace)\b/i.test(base) &&
        !/^(?:garage|outbuilding|balcony|terrace)\s+(?:floor )?area/i.test(base))) {
      return label && !roomRE.test(base) ? {error:'unclear_scope'} : null;
    }
    return {...value, kind:'extra', name:extra[0][1].toLowerCase()};
  }
  if (!label && !approx) return null;
  if (roomRE.test(base) || nearby.test(previous) || (approx && nearby.test(next))) return null;
  if (value.error) return value;
  if (/\b(?:proposed|potential|planned|maximum|minimum|extension|existing and|communal|combined)\b/i.test(base) ||
      /(?:\d\s*(?:-|to)\s*$|\d\s*[x×]\s*$|[\d][.,]\s*$)/i.test(value.prefix) ||
      /^\s*(?:[-/+=]|\bto\b)\s*\d/i.test(value.suffix)) return {error:'ambiguous_area'};
  if (/\d\s*(?:m|ft)?\s*[x×]\s*\d/i.test(line)) return {error:'ambiguous_area'};
  if (/\bliving area\b/i.test(line) && !/\b(?:total|overall|internal|net|gross)\b/i.test(line)) return {error:'unclear_scope'};
  if (modifier) return {...value,...modifier};
  if (/\b(?:includes?|excludes?|excluding|including|restricted height|low headroom)\b/i.test(line)) return {error:'unclear_scope'};
  if (approx && value.suffix.replace(/[).]/g,'').trim()) return null;
  const internal = /\b(?:internal|GIA|NIA|GIFA|main house|main dwelling|living|usable|habitable|residential)\b/i.test(line);
  return {...value, kind:approx ? 'approx' : internal ? 'inside' : 'total'};
}

// Resolve the entire plan in one pass. Never fall through to a more permissive
// match after an inconsistent pair, ambiguous total or unsupported qualifier.
function readFloorplanText(text) {
  const fail = status => ({status});
  if (typeof text !== 'string' || !text.trim()) return fail('no_text');
  if (text.length > 100000 || text.split(/[\r\n]/).some(s=>s.length > 2048)) return fail('ambiguous_area');
  const rows = planLines(text);
  const groups = {exclusive:[],inclusive:[],inside:[],total:[],extra:[],approx:[]};
  for (let i=0; i<rows.length; i++) {
    const row = classifyLine(rows[i], rows[i-1] || '', rows[i+1] || '');
    if (row?.error) return fail(row.error);
    if (row) groups[row.kind].push(row);
  }
  const {exclusive,inclusive,inside,total,extra,approx} = groups;
  const plain = [...inside,...total];
  const ok = row => ({status:'ok',area:row.raw});
  const excluded = (row,name,restricted=false) => ({status:'ok',garageAreas:{
    excluding:row.metric,excludedStructure:name,restrictedHeadHeight:restricted}});
  if (exclusive.length || inclusive.length) {
    if (exclusive.length !== 1 || inclusive.length > 1 || plain.length || approx.length) return fail('unclear_scope');
    const [out] = exclusive, [inc] = inclusive;
    if (inc && (inc.signature !== out.signature || inc.amount <= out.amount)) return fail('unclear_scope');
    if (extra.some(e => !out.signature.split('|').includes(e.name))) return fail('unclear_scope');
    if (inc && extra.length === 1 && !out.restricted &&
        Math.abs(out.amount + extra[0].amount - inc.amount) > 0.16) return fail('ambiguous_area');
    return excluded(out,out.name,out.restricted);
  }
  if (extra.length) {
    if (inside.length !== 1 || total.length !== 1 || approx.length) return fail('unclear_scope');
    const names = extra.map(e=>e.name);
    if (new Set(names).size !== names.length) return fail('ambiguous_area');
    const sum = extra.reduce((value,e)=>value+e.amount,inside[0].amount);
    if (Math.abs(sum-total[0].amount) > 0.16) return fail('ambiguous_area');
    return excluded(inside[0],names.join(' and '));
  }
  if (plain.length > 1 || (plain.length && approx.length) || approx.length > 1) return fail('ambiguous_area');
  if (plain.length) return ok(plain[0]);
  if (approx.length && rows.filter(s=>s.match(measureRE)).length === 1) return ok(approx[0]);
  return fail('no_area');
}
function parseFloorplanArea(text) {
  return readFloorplanText(text).area || null;
}
function parseFloorplanGarageAreas(text) {
  return readFloorplanText(text).garageAreas || null;
}
if (typeof module !== 'undefined') module.exports = { parseProperty, decodeModel, readModel, parseFloorplanArea, parseFloorplanGarageAreas, readFloorplanText, toMetricArea, parseTenure };
