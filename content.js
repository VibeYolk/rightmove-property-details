(() => {
  const records = new Map();
  const linkSelector = 'a[href*="/properties/"]';
  const cardSelector = 'article, .propertyCard, [data-testid="property-card"], [data-testid^="propertyCard-"]';
  let autoOcr = false;
  let sequence = 0;
  let previousScript;
  let hints = new Map();

  // Reuse structured fields already present on this search page. Never read
  // a neighbouring card's text or execute a script embedded by the page.
  function searchFields(id) {
    const script = document.getElementById('__NEXT_DATA__');
    if (!script) return null;
    if (script !== previousScript) {
      previousScript = script;
      hints = new Map();
      try {
        const source = script.textContent;
        if (source.length > 8_000_000) return null;
        const listings = JSON.parse(source)?.props?.pageProps?.searchResults?.properties;
        if (Array.isArray(listings)) {
          for (const listing of listings) {
            if (!listing || !/^\d{4,12}$/.test(listing.id)) continue;
            const key = String(listing.id);
            if (!hints.has(key) || !listing.featuredProperty) hints.set(key, listing);
          }
        }
      } catch { /* Search-page fields are optional. */ }
    }
    const item = hints.get(id);
    if (!item) return null;
    try {
      const data = parseProperty({
        ...item,
        sizings: [...(Array.isArray(item.sizings) ? item.sizings : []),
          ...(typeof item.displaySize === 'string' ? [item.displaySize] : [])],
        // A truncated listing summary is not a reliable source of charges.
        keyFeatures: [], text: null
      });
      data.size = toMetricArea(data.size);
      return Object.values(data).some(Boolean) ? data : null;
    } catch { return null; }
  }

  chrome.storage.local.get({ocrEnabled:false}).then(settings => {
    autoOcr = settings.ocrEnabled === true;
    if (autoOcr) for (const record of records.values()) startScan(record, true);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.ocrEnabled) return;
    autoOcr = changes.ocrEnabled.newValue === true;
    for (const record of records.values()) {
      if (autoOcr) startScan(record, true);
      else if (record.scanning && record.automatic) {
        record.seq++; record.scanning = false; record.status = '';
        render(record);
      }
    }
  });

  function cancelMessage(record, type, requestId) {
    try {
      chrome.runtime.sendMessage({type,id:record.id,requestId}).catch(() => {});
    } catch { /* The extension was unloaded. */ }
  }
  function cancel(record) {
    if (record.requestId) {
      cancelMessage(record, 'CANCEL_PROPERTY', record.requestId);
      record.requestId = null;
    }
    if (record.scanning && record.automatic) {
      cancelMessage(record, 'CANCEL_AUTO', record.scanId);
      record.seq++;
      record.scanning = false;
      record.attempted = false;
      record.status = '';
      render(record);
    }
  }
  const observer = new IntersectionObserver(entries => {
    const incoming = [];
    for (const entry of entries) {
      const record = records.get(entry.target);
      if (!record) continue;
      record.near = entry.isIntersecting;
      if (!record.near) cancel(record);
      else incoming.push(entry);
    }
    const visible = e => e.boundingClientRect.bottom > 0 && e.boundingClientRect.top < innerHeight;
    incoming.sort((a,b) => Number(visible(b)) - Number(visible(a)));
    for (const entry of incoming) {
      const record = records.get(entry.target);
      if (!record?.near || document.hidden) continue;
      if (!record.ready) load(record);
      else if (autoOcr && !record.attempted) startScan(record, true);
    }
  }, {rootMargin:'350px 0px'});
  document.addEventListener('visibilitychange', () => {
    for (const record of records.values()) {
      if (document.hidden) cancel(record);
      else if (record.near && !record.ready) load(record);
      else if (autoOcr && !record.attempted) startScan(record, true);
    }
  });

  function listingId(link) {
    const href = link.getAttribute('href') || '';
    return href.match(/^(?:https:\/\/www\.rightmove\.co\.uk)?\/properties\/(\d{4,12})(?=[/?#]|$)/i)?.[1];
  }
  function findCard(link, id) {
    let fallback = null;
    for (let el = link.parentElement; el && el !== document.body; el = el.parentElement) {
      if (!el.querySelector('img')) continue;
      for (const other of el.querySelectorAll(linkSelector)) {
        const otherId = listingId(other);
        if (otherId && otherId !== id) return fallback;
      }
      if (el.textContent.trim().length <= 50) continue;
      if (el.matches('article, .propertyCard, [data-testid="property-card"]') ||
          /^propertyCard-(?:vrt-)?\d+$/.test(el.getAttribute('data-testid') || '')) return el;
      const rect = el.getBoundingClientRect();
      if (!fallback && rect.width > 280 && rect.height > 140) fallback = el;
    }
    return fallback;
  }
  function discard(record) {
    cancel(record);
    record.seq++;
    observer.unobserve(record.card);
    records.delete(record.card);
    record.card.classList.remove('rm-extra-host');
    record.box?.remove();
  }
  function scan(root) {
    if (!root.isConnected) return;
    const found = new Map();
    const links = root.matches(linkSelector) ? [root] : root.querySelectorAll(linkSelector);
    for (const link of links) {
      const id = listingId(link);
      if (!id) continue;
      const parent = link.closest('.rm-extra-host');
      const prior = records.get(parent);
      if (prior?.id === id && (!prior.box || parent.contains(prior.box))) continue;
      const wrapper = link.closest(cardSelector);
      if (wrapper && found.get(wrapper) === id) continue;
      const card = findCard(link, id);
      if (card) found.set(card, id);
    }
    for (const [card,id] of found) {
      // Featured banners and the nested listing can link to the same ID.
      // Keep one host per branch, not one per ID across the entire page.
      const outer = card.parentElement?.closest('.rm-extra-host');
      if (outer && records.get(outer)?.id === id) continue;
      const prior = records.get(card);
      if (prior?.id === id && (!prior.box || card.contains(prior.box))) continue;
      if (prior) discard(prior);
      for (const child of card.querySelectorAll('.rm-extra-host')) {
        const nested = records.get(child);
        if (nested?.id === id) discard(nested);
      }
      // A cloned card can carry a stale row without its JS record.
      for (const row of card.querySelectorAll('.rm-extra-details')) {
        if (!records.has(row.closest('.rm-extra-host'))) row.remove();
      }
      records.set(card, {card, id, seq:0, status:'', scanning:false, ready:false, near:false});
      card.classList.add('rm-extra-host');
      observer.observe(card);
    }
  }
  function row(label, value) {
    const line = document.createElement('span');
    const name = document.createElement('strong'); name.textContent = label + ': ';
    line.append(name, document.createTextNode(value)); return line;
  }
  function render(record) {
    const {box, data} = record;
    const size = record.ocrSize || data.size || 'Not found';
    const sizeRow = row('Size', size);
    if (record.hasFloorplan && !record.ocrSize) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'rm-scan-button';
      button.textContent = record.scanning ? 'Scanning…' : 'Scan floorplan';
      button.disabled = record.scanning;
      button.title = 'Use local OCR to read the floorplan';
      button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); startScan(record, false); });
      sizeRow.append(' ', button);
    }
    if (record.status) sizeRow.append(document.createTextNode(` (${record.status})`));
    box.replaceChildren(sizeRow, row('Tenure', data.tenureType || 'Not found'), row('Council tax', data.tax || 'Not found'), row('Ground rent', data.ground || 'Not found'), row('Service charge', data.service || 'Not found'), row('Lease remaining', data.lease || 'Not found'));
    box.title = 'Not found means the extension could not find a value, not that the listing has none. Verify all details with the agent.';
    if (record.status && record.excerpt) {
      const details = document.createElement('details');
      details.className = 'rm-ocr-lines';
      const summary = document.createElement('summary');
      summary.textContent = 'Review OCR text';
      const text = document.createElement('div');
      text.textContent = record.excerpt;
      details.append(summary, text);
      details.addEventListener('click', event => event.stopPropagation());
      box.append(details);
    }
  }
  async function startScan(record, automatic) {
    if (!record.hasFloorplan || record.ocrSize || record.scanning || !record.card.isConnected) return;
    if (automatic && (!autoOcr || !record.near || document.hidden)) return;
    record.attempted = true;
    record.scanning = true; record.automatic = automatic; record.status = '';
    record.excerpt = '';
    const seq = ++record.seq;
    const requestId = record.scanId = ++sequence;
    render(record);
    try {
      const result = await chrome.runtime.sendMessage({type:'GET_FLOORPLAN', id:record.id, automatic, requestId});
      if (seq !== record.seq) return;
      if (result?.status === 'ok') record.ocrSize = result.size;
      else if (result?.status !== 'cancelled') {
        const messages = {
          blocked: 'Floorplan request blocked', busy: 'Queue full; try again',
          unavailable: 'Floorplan unavailable; refresh', download_failed: 'Floorplan could not be downloaded',
          image_unsupported: 'Floorplan image unsupported or too large', engine_error: 'OCR could not start',
          unit_conflict: 'Area units disagree or are unclear', ambiguous_area: 'Conflicting areas - check floorplan',
          unclear_scope: 'Check which areas are included', no_text: 'No text recognised', no_area: 'Text found; total area not recognised'
        };
        record.status = messages[result?.status] || 'Floorplan could not be read';
        record.excerpt = result?.excerpt || '';
      }
    } catch { if (seq === record.seq) record.status = 'Floorplan could not be read'; }
    if (seq === record.seq) { record.scanning = false; render(record); }
  }

  function showPending(record) {
    const {box,hint} = record;
    if (!hint) { box.textContent = 'Loading property details…'; return; }
    const labels = {size:'Size',tenureType:'Tenure',tax:'Council tax',ground:'Ground rent',service:'Service charge',lease:'Lease remaining'};
    box.replaceChildren();
    for (const [key,label] of Object.entries(labels)) if (hint[key]) box.append(row(label, hint[key]));
    box.append(document.createTextNode('Loading other details…'));
  }
  async function load(record) {
    const {card, id} = record;
    if (record.ready || record.requestId || !card.isConnected) return;
    if (!record.box) {
      record.box = document.createElement('div');
      record.box.className = 'rm-extra-details';
      record.box.setAttribute('aria-label', 'Additional property details');
      record.hint = searchFields(id);
      card.appendChild(record.box);
      if (record.hint && Object.values(record.hint).every(v => v && v !== 'Ask agent')) {
        record.ready = true;
        record.data = record.hint;
        render(record);
        return;
      }
      showPending(record);
    }
    const {box, hint} = record;
    const requestId = record.requestId = ++sequence;
    let result;
    try { result = await chrome.runtime.sendMessage({type:'GET_PROPERTY', id, requestId}); }
    catch { result = {error:'unavailable'}; }
    if (record.requestId !== requestId || records.get(card) !== record || !card.isConnected) return;
    record.requestId = null;
    record.ready = true;
    if (!result?.data || result.error) {
      const status = result?.error === 'blocked' ? 'Rightmove blocked automatic requests.' : 'Details could not be loaded.';
      if (hint) {
        box.lastChild?.remove();
        box.append(document.createTextNode(status));
      } else box.textContent = status;
      box.classList.add('rm-extra-error');
      return;
    }
    record.data = result.data;
    if (hint) {
      for (const [key,value] of Object.entries(hint)) if (!record.data[key] && value) record.data[key] = value;
    }
    // A structured search-page measurement is preferable to an OCR estimate.
    if (record.data.size === 'Ask agent' && hint?.size && hint.size !== 'Ask agent') record.data.size = hint.size;
    record.hasFloorplan = result.hasFloorplan && (!record.data.size || record.data.size === 'Ask agent');
    record.ocrSize = record.hasFloorplan ? result.ocrSize || null : null;
    render(record);
    if (autoOcr) startScan(record, true);
  }

  // Batch only changed card subtrees. Ignore our own renders and unrelated
  // changes (e.g. ad rotations) instead of rescanning every link on the page.
  const dirty = new Set();
  let frame = 0;
  function flush() {
    frame = 0;
    for (const record of records.values()) {
      const {card,box,id} = record;
      if (!card.isConnected) { discard(record); continue; }
      if ((box && !card.contains(box)) || (dirty.has(card) &&
          !Array.from(card.querySelectorAll(linkSelector)).some(link => listingId(link) === id))) {
        discard(record);
        dirty.add(card);
      }
    }
    for (const root of dirty) scan(root);
    dirty.clear();
  }
  new MutationObserver(changes => {
    let removed = false;
    for (const change of changes) {
      const target = change.target;
      if (target.closest('.rm-extra-details')) continue;
      if (target.id === '__NEXT_DATA__') previousScript = null;
      if (change.type === 'attributes') {
        const card = target.closest('.rm-extra-host,' + cardSelector);
        if (card || target.matches(linkSelector)) dirty.add(card || target);
        continue;
      }
      const host = target.closest('.rm-extra-host');
      const container = host || target.closest(cardSelector);
      if (change.removedNodes.length) {
        removed = true;
        if (host) dirty.add(host);
      }
      for (const node of change.addedNodes) {
        if (node.nodeType !== 1 || node.matches('.rm-extra-details')) continue;
        if (container) dirty.add(container);
        else if (node.matches(linkSelector) || node.querySelector(linkSelector)) dirty.add(node);
        else if (node.matches('img') && target.parentElement?.querySelector(linkSelector)) dirty.add(target.parentElement);
      }
      if (!host && container) dirty.add(container);
    }
    if ((dirty.size || removed) && !frame) frame = requestAnimationFrame(flush);
  }).observe(document.documentElement, {childList:true, subtree:true, attributes:true, attributeFilter:['href']});
  scan(document.documentElement);
})();
