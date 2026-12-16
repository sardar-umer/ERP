/**
 * Reads a contractor work-order BOQ from Excel.
 *
 * Understands: sections and sub-sections, a long description followed by priced lines (i, ii / a, b / no number),
 * comparative statements with several contractors' rates, whole-contract discounts, amounts added after the total,
 * and totals (used to check that nothing was missed). Nothing is saved here: the import window shows the result first.
 */

export const IMPORT_CATEGORIES = [
  'Civil Works', 'Finishes', 'Materials', 'Labor',
  'Electrical', 'Plumbing', 'HVAC System', 'Sewerage', 'Water Supply & Gas',
  'Consultancy', 'Contingency', 'Miscellaneous'
];

const MAX_ROWS = 5000;
const MAX_COLS = 60;

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const squash = (v) => clean(v).replace(/\s/g, '').toLowerCase();
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const closeTo = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.000001);

const UNIT_NAMES = {
  cft: 'Cft', sft: 'Sft', rft: 'Rft', kg: 'Kg', kgs: 'Kg', ton: 'Ton', tons: 'Ton',
  no: 'Nos', nos: 'Nos', job: 'Job', ls: 'Job', lumpsum: 'Job', m: 'Mtr', mtr: 'Mtr', meter: 'Mtr'
};
export const normalizeUnit = (raw) => {
  const text = clean(raw);
  return UNIT_NAMES[text.toLowerCase().replace(/[^a-z]/g, '')] || text.replace(/^\W+$/, '');
};

/** How a serial number is written: 1 / 1.1 = num, A = upper, A.01 = code, a) / iv = lower */
const serialStyle = (sn) => {
  const s = clean(sn);
  if (!s) return '';
  if (/^\d+([.-]\d+)*[.)]*$/.test(s)) return 'num';
  if (/^[A-Z]{1,3}[.-]\s*\d+/.test(s)) return 'code';
  if (/^[A-Z][.)]*$/.test(s)) return 'upper';
  if (/^\(?[a-z]{1,5}[.)]*$/.test(s)) return 'lower';
  return 'text';
};

const isDiscount = (t) => /\b(discount|rebate)\b/i.test(t);
const isTotal = (t) => /^\W*(sub[\s-]*total|grand\s*total|g\.?\s*total|net\s*total|total)\b/i.test(t);

const LEAD_WORDS = /^(?:(?:providing|provide|supplying|supply|supplied|laying|fixing|fix|mixing|mix|placing|place|applying|application|installing|installation|intallation|handing over|fabricating|fabrication|testing|testisting|commissioning|compacting|compact|disinfecting|cutting|bending|binding|hoisting|vibrating|curing|and|of|in|position)\b[\s,&/.)]*|[,&/]\s*)+/i;

/** Short readable name out of a long BOQ description */
export const shortTitle = (text, max = 70, stopAtComma = true) => {
  const full = clean(text).replace(/^[a-z]\)\s*\.?\s*/i, '');
  const trimmed = full.replace(LEAD_WORDS, '');
  const base = trimmed.length >= 8 ? trimmed : full;
  let out = base;
  if (out.length > max) {
    const stop = out.slice(12).search(stopAtComma ? /[,;(]|\.\s|\s(?:including|as per|as specified|complete)\b/i : /\s(?:including|as per|as specified|complete)\b/i);
    if (stop >= 0 && stop + 12 <= max) out = out.slice(0, stop + 12);
    else out = out.slice(0, max).replace(/\s+\S*$/, '');
  }
  out = out.replace(/(?:[\s,.;:(&-]+|\s(?:and|or|of|in|at|to|as|for|with|the|not|any|including|shall|is))+$/i, '');
  return out ? out[0].toUpperCase() + out.slice(1) : '';
};

/** Section heading trimmed to something that fits a Phase */
const shortSection = (text) => {
  const t = clean(text).replace(/[“”"]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length <= 60) return t;
  const sector = t.match(/\bSectors?\b.*$/i);
  const pick = (sector ? sector[0] : t).replace(/\b(labou?r rate|work with material)\b.*$/i, '').trim();
  return (pick.length > 60 ? pick.slice(0, 60).replace(/\s+\S*$/, '') : pick).replace(/[\s,.;:-]+$/, '');
};

const CATEGORY_RULES = [
  ['Contingency', /\bcontingenc/i],
  ['HVAC System', /\b(split ac|air condition|hvac|ducting work)\b/i],
  ['Sewerage', /\b(sewer|manhole cover|pvc manhole|floor drain|upvc pipe class|soil pipe)\b/i],
  ['Plumbing', /\b(wash basin|water closet|commode|towel rail|soap dish|toilet paper|mirrors?|accessories set|vanity)\b(?!.*\blight)/i],
  ['Water Supply & Gas', /\b(pprc|bib cocks?|stop cocks?|(?:ball|gate|foot) valve|mixer|geyser|centrifugal pump|shower|bath set|sink|water tanks?)\b/i],
  ['Finishes', /\b(tiles?|granite|marble|paint|gypsum|pop ceiling|doors?|wardrobe|kitchen (?:cabinets?|fabrication|top)|railing|handrail|cladding|alumini?um (?:sliding|window|door)\w*|glass|terrazzo)\b/i],
  ['Electrical', /\b(cable|transformer|earthing|distribution box|switch|socket|ceiling fan|lights?|wiring|joint kit)\b/i]
];
const CIVIL = /^(excavation|back ?filling|filling|earth filling|rcc|pcc|.*\b(bricks?|sand|water proofing|pavers|kerb stone|masonry|brick|steel reinforcement|reinforcement bars|deformed bars|plaster|asphalt|base & sub|subbase|anti-termite|bitumen)\b)/i;

const guessCategory = (text, sections) => {
  const names = sections.join(' ');
  const head = clean(text);
  if (CIVIL.test(head.slice(0, 45))) return 'Civil Works';
  if (/electrical works?/i.test(names) && !/civil/i.test(names)) return 'Electrical';
  const hit = CATEGORY_RULES.find(([, re]) => re.test(head));
  if (hit) return hit[0];
  return 'Civil Works';
};

/** Sheet → plain grid of { v, w } (value and the text Excel shows, so "1.10" stays 1.10) */
const toGrid = (XLSX, ws) => {
  if (!ws || !ws['!ref']) return [];
  const range = XLSX.utils.decode_range(ws['!ref']);
  const grid = [];
  for (let r = 0; r <= Math.min(range.e.r, MAX_ROWS); r += 1) {
    const row = [];
    for (let c = 0; c <= Math.min(range.e.c, MAX_COLS); c += 1) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      row.push(cell && cell.t !== 'e' && cell.v !== undefined && cell.v !== '' ? { v: cell.v, w: cell.w } : null);
    }
    grid.push(row);
  }
  return grid;
};

const val = (row, c) => (row && c >= 0 && row[c] ? row[c].v : undefined);
const txt = (row, c) => {
  const v = val(row, c);
  return typeof v === 'string' ? clean(v) : '';
};
const shown = (row, c) => (row && c >= 0 && row[c] ? clean(isNum(row[c].v) ? (row[c].w || row[c].v) : row[c].v) : '');

const findHeader = (grid) => {
  for (let r = 0; r < Math.min(grid.length, 40); r += 1) {
    const row = grid[r];
    const desc = row.findIndex((c) => c && /^(description|itemdescription|descriptionof|particulars)/.test(squash(c.v)));
    if (desc < 0) continue;
    const next = grid[r + 1] || [];
    const nextIsHeader = !next.some((c) => c && isNum(c.v)) && next.some((c) => c && /qty|quantity|rate|amount/i.test(String(c.v)));
    const rows = nextIsHeader ? [row, next] : [row];
    const find = (re) => {
      for (const hr of rows) {
        const i = hr.findIndex((c) => c && re.test(squash(c.v)));
        if (i >= 0) return i;
      }
      return -1;
    };
    const qty = find(/^(qty|quantity|boqqty|estqty|estimatedquantity|quantities)\.?$/);
    const unit = find(/^(unit|units|uom)\.?$/);
    const sn = find(/^(s\.?\/?no|sr\.?\/?no|s\.?n|sn|item\.?no|serialno|s#|sr#|sr|no)\.?$/);
    if (qty >= 0 && unit >= 0) return { row: r, rows, first: r + rows.length, desc, qty, unit, sn };
  }
  return null;
};

/** Every rate column in the sheet, found by checking that quantity × rate gives the amount column beside it */
const findRateColumns = (grid, h) => {
  const body = grid.slice(h.first).filter((row) => isNum(val(row, h.qty)) && val(row, h.qty) > 0 && txt(row, h.unit));
  if (!body.length) return [];
  const width = Math.max(...body.map((r) => r.length));
  const found = [];
  const usedAmounts = new Set();
  for (let rate = Math.min(h.qty, h.unit); rate < width; rate += 1) {
    if (rate === h.qty || rate === h.unit || usedAmounts.has(rate)) continue;
    const priced = body.filter((row) => isNum(val(row, rate)) && val(row, rate) > 0);
    if (priced.length < body.length * 0.5) continue;
    for (let amount = rate + 1; amount <= rate + 3 && amount < width; amount += 1) {
      if (amount === h.qty || amount === h.unit) continue;
      const ok = priced.filter((row) => isNum(val(row, amount)) && Math.abs(val(row, h.qty) * val(row, rate) - val(row, amount)) <= Math.max(1, val(row, amount) * 0.002)).length;
      // A column of 1s beside its own amounts would also "match": quantities of 1 alone prove nothing
      const proof = priced.some((row) => val(row, h.qty) !== 1) || priced.length === 1;
      if (ok >= priced.length * 0.8 && proof) {
        const top = clean(val(h.rows[0], rate));
        const own = h.rows.some((hr) => clean(val(hr, rate)));
        const generic = !top || /^(boq|boq amount|rate|unit rate|rate ?\(rs\.?\)|price|unit price|amount)\.?$/i.test(top);
        found.push({ rate, amount, label: generic ? (own ? 'Main rate' : 'Rate without a heading') : top, main: generic && own });
        usedAmounts.add(amount);
        break;
      }
    }
  }
  return found;
};

const columnLetter = (c) => (c < 26 ? String.fromCharCode(65 + c) : `${String.fromCharCode(64 + Math.floor(c / 26))}${String.fromCharCode(65 + (c % 26))}`);

/**
 * Read one sheet with one of its rate columns.
 * Returns { error } or { title, rateColumns, rateIndex, sections, lines, zeroLines, discount, extras, totals, warnings }.
 */
export const readBoqSheet = (XLSX, ws, rateIndex = null) => {
  const grid = toGrid(XLSX, ws);
  const h = findHeader(grid);
  if (!h) return { error: 'No BOQ table found on this sheet. It needs headings for Description, Unit and Quantity.' };
  const rateColumns = findRateColumns(grid, h);
  if (!rateColumns.length) return { error: 'No rates found on this sheet. Quantity × rate must give the amount beside it.' };

  const preferred = Math.max(0, rateColumns.findIndex((p) => p.main));
  const chosen = rateIndex !== null && rateColumns[rateIndex] ? rateIndex : preferred;
  const { rate, amount } = rateColumns[chosen];

  const firstValueCol = Math.min(h.qty, h.unit, rate);
  const textCols = [];
  for (let c = h.sn >= 0 ? h.sn + 1 : 0; c < firstValueCol; c += 1) textCols.push(c);

  // 1. Sort every row: priced line, total, discount or text
  const rows = [];
  for (let r = h.first; r < grid.length; r += 1) {
    const row = grid[r];
    let sn = shown(row, h.sn);
    let text = textCols.map((c) => txt(row, c)).filter(Boolean).join(' ');
    // Totals and notes are often typed in the serial column
    if (sn.length > 14 || (!text && serialStyle(sn) === 'text')) { text = [sn, text].filter(Boolean).join(' '); sn = ''; }
    const qty = val(row, h.qty);
    const rateValue = val(row, rate);
    const amountValue = isNum(val(row, amount)) ? val(row, amount) : 0;
    if (!text && !sn && !isNum(qty)) continue;
    const base = { excelRow: r + 1, sn, text, amount: amountValue };
    // "Total … (After Discount)" is a total, so totals are recognised first
    if (isTotal(text)) rows.push({ ...base, kind: 'total' });
    else if (isDiscount(text)) rows.push({ ...base, kind: 'discount' });
    else if (isNum(qty) && txt(row, h.unit)) rows.push({ ...base, kind: 'line', qty, rate: isNum(rateValue) ? rateValue : 0, unit: normalizeUnit(txt(row, h.unit)) });
    else if (text) rows.push({ ...base, kind: 'text' });
  }
  const lastLine = rows.reduce((last, x, i) => (x.kind === 'line' ? i : last), -1);
  if (lastLine < 0) return { error: 'No priced lines found on this sheet.' };

  // 2. Walk down, keeping the current section(s) and the description the next lines belong to
  const sections = []; // { id, name, full, level, parent }
  let path = []; // open sections: { id, style }
  let parent = null; // { sn, title, texts }
  const lines = [];
  const zeroLines = [];
  const warnings = [];
  const totals = [];
  let running = 0;
  let sinceTotal = 0;

  /** A heading opens a section when what follows is numbered work of its own, not lines (i, ii / a, b) under it */
  const opensSection = (i) => {
    const x = rows[i];
    if (x.kind !== 'text' || !serialStyle(x.sn) || x.text.length > 160) return false;
    const at = rows.findIndex((n, j) => j > i && j <= lastLine && (n.kind === 'line' || n.kind === 'text'));
    if (at < 0) return false;
    const nextStyle = serialStyle(rows[at].sn);
    return ['num', 'upper', 'code'].includes(nextStyle) || (nextStyle === 'lower' && opensSection(at));
  };

  rows.slice(0, lastLine + 1).forEach((x, i) => {
    if (x.kind === 'total') {
      totals.push({ label: x.text, amount: x.amount, excelRow: x.excelRow, matchesLines: closeTo(sinceTotal, x.amount) });
      sinceTotal = 0;
      parent = null;
      return;
    }
    if (x.kind === 'discount') return;
    if (x.kind === 'text') {
      const style = serialStyle(x.sn);
      if (opensSection(i)) {
        const same = path.findIndex((p) => p.style === style);
        if (same >= 0) path = path.slice(0, same);
        const id = `s${sections.length + 1}`;
        sections.push({ id, name: shortSection(x.text), full: x.text, level: path.length, parent: path[path.length - 1]?.id || null });
        path = [...path, { id, style }];
        parent = null;
      } else if (!style && parent) {
        // A description continued on the next row, or a sub-heading inside the same item
        parent = parent.priced
          ? { ...parent, extra: x.text, priced: false }
          : { ...parent, texts: [...parent.texts, x.text] };
      } else {
        parent = { row: x.excelRow, sn: x.sn, title: x.text, texts: [x.text], extra: '', priced: false };
      }
      return;
    }

    // Priced line
    const style = serialStyle(x.sn);
    const own = ['num', 'upper', 'code'].includes(style);
    if (own) parent = null;
    const heading = parent ? shortTitle(parent.title, 60) : '';
    const lineName = x.text ? shortTitle(x.text, parent ? 50 : 70) : '';
    const title = parent ? [heading, lineName].filter(Boolean).join(' – ') : lineName;
    const description = [...(parent?.texts || []), parent?.extra, x.text].filter(Boolean).join('\n') || title;
    const code = [parent?.sn, x.sn].map((n) => clean(n).replace(/[().\s]+$/, '')).filter(Boolean).join(' ');
    if (parent) parent.priced = true;

    const line = {
      key: `r${x.excelRow}`,
      excelRow: x.excelRow,
      group: parent?.row || x.excelRow,
      itemCode: code,
      title: title || `Line ${x.excelRow}`,
      description,
      unit: x.unit,
      quantity: Math.round(x.qty * 1e4) / 1e4,
      rate: Math.round(x.rate * 1e6) / 1e6,
      sectionIds: path.map((p) => p.id),
      category: ''
    };
    if (!(x.qty > 0)) { zeroLines.push(line); return; }
    const names = path.map((p) => sections.find((s) => s.id === p.id)?.full || '');
    line.category = guessCategory(parent ? `${parent.title.replace(LEAD_WORDS, '').slice(0, 110)} ${x.text.slice(0, 60)}` : x.text.replace(LEAD_WORDS, '').slice(0, 110), names);
    const value = x.qty * x.rate;
    running += value;
    sinceTotal += value;
    if (!(x.rate > 0)) warnings.push(`Row ${x.excelRow}: "${line.title}" has no rate`);
    else if (Math.abs(value - x.amount) > 1) warnings.push(`Row ${x.excelRow}: the file shows ${round2(x.amount).toLocaleString('en-PK')}, but quantity × rate is ${round2(value).toLocaleString('en-PK')}`);
    if (!x.unit) warnings.push(`Row ${x.excelRow}: "${line.title}" has no unit`);
    lines.push(line);
  });

  // Two different items in one section must not share a title (100 KVA and 200 KVA transformer)
  const titleKey = (l) => `${l.sectionIds.join('/')}|${l.title.toLowerCase()}`;
  const count = (list) => list.reduce((m, l) => m.set(titleKey(l), (m.get(titleKey(l)) || 0) + 1), new Map());
  let seen = count(lines);
  const repeated = new Set(lines.filter((l) => seen.get(titleKey(l)) > 1).map((l) => l.group));
  lines.filter((l) => repeated.has(l.group)).forEach((l) => {
    const [first, ...rest] = l.description.split('\n');
    l.title = [shortTitle(first, 60, false), rest.length ? shortTitle(rest[rest.length - 1], 60, false) : ''].filter(Boolean).join(' – ');
  });
  seen = count(lines);
  lines.filter((l) => seen.get(titleKey(l)) > 1 && l.itemCode).forEach((l) => { l.title = `${l.title} (${l.itemCode})`; });

  // 3. Below the last line: totals, discount, and amounts added on top (testing, overheads, tax)
  let discount = 0;
  const extras = [];
  rows.slice(lastLine + 1).forEach((x) => {
    if (x.kind === 'total') {
      if (x.amount > 0) totals.push({ label: x.text, amount: x.amount, excelRow: x.excelRow, matchesLines: closeTo(sinceTotal, x.amount) || closeTo(running, x.amount), closing: true });
    } else if (x.kind === 'discount') {
      discount += x.amount > 0 && x.amount <= 1 ? running * x.amount : Math.abs(x.amount);
    } else if (x.kind === 'text' && x.amount > 0 && x.text) {
      const overhead = /\b(o\/?h|over ?heads?|profit)\b/i.test(x.text);
      extras.push({ key: `x${x.excelRow}`, excelRow: x.excelRow, title: x.text.slice(0, 90), description: x.text, amount: round2(x.amount), include: !overhead });
    }
  });

  const title = grid.slice(0, h.row)
    .map((row) => clean(row.map((c) => (c && typeof c.v === 'string' ? c.v : '')).filter(Boolean).join(' ')))
    .filter((t) => t && !/^(bill of quantity|annex)/i.test(t));
  const allText = grid.slice(0, h.first + 3).flat().map((c) => (c ? String(c.v) : '')).join(' ');

  return {
    heading: title.slice(0, 4).join(' · '),
    labourRate: /labou?r[\s-]*rate/i.test(allText),
    rateColumns: rateColumns.map((p) => ({ label: p.label, column: columnLetter(p.rate) })),
    rateIndex: chosen,
    sections: sections.filter((s) => lines.some((l) => l.sectionIds.includes(s.id))),
    lines,
    zeroLines,
    discount: round2(discount),
    extras,
    totals,
    warnings
  };
};

/** Open the file and read every sheet; the visible sheet with the most lines is picked first */
export const readBoqWorkbook = (XLSX, data) => {
  const book = XLSX.read(data, { type: 'array' });
  const sheets = book.SheetNames.map((name, i) => {
    const result = readBoqSheet(XLSX, book.Sheets[name]);
    return { name, hidden: Boolean(book.Workbook?.Sheets?.[i]?.Hidden), count: result.lines?.length || 0, result };
  });
  const best = sheets.reduce((b, s, i) => {
    const score = s.count + (s.hidden ? 0 : 100000) * (s.count ? 1 : 0);
    return score > b.score ? { i, score } : b;
  }, { i: 0, score: -1 }).i;
  return { book, sheets, best };
};

/**
 * Lines as they will be saved. A whole-contract discount lowers every rate by the same share, because sublet
 * contracts are quantity × rate; the rate before discount is kept in the notes. The share is worked out on every
 * line in the file (fullGross), so leaving a line out does not change the rates of the others.
 */
export const buildImportItems = ({ lines, extras = [], sections = [], names = {}, discount = 0, fullGross = null, notesPrefix = '' }) => {
  const gross = lines.reduce((s, l) => s + l.quantity * l.rate, 0);
  const base = fullGross ?? gross;
  const share = base > 0 ? Math.min(Math.max(Number(discount) || 0, 0), base) / base : 0;
  const byId = new Map(sections.map((s) => [s.id, s]));
  const phases = [];
  const phaseOf = (line) => {
    const name = line.sectionIds.map((id) => clean(names[id] ?? byId.get(id)?.name)).filter(Boolean).join(' – ');
    if (!name) return 'General';
    const key = line.sectionIds.join('/');
    let at = phases.indexOf(key);
    if (at < 0) { phases.push(key); at = phases.length - 1; }
    // Numbered so the BOQ tab, which sorts phases by name, keeps the order of the file
    return `${String(at + 1).padStart(2, '0')}. ${name}`;
  };
  const items = lines.map((l) => ({
    itemCode: l.itemCode,
    title: clean(l.title),
    description: l.description,
    unit: clean(l.unit),
    estimatedQuantity: l.quantity,
    estimatedUnitPrice: share > 0 ? Math.round(l.rate * (1 - share) * 1e6) / 1e6 : l.rate,
    phase: phaseOf(l),
    category: l.category,
    notes: [notesPrefix, share > 0 ? `Rate before discount: ${l.rate}` : ''].filter(Boolean).join('. ')
  }));
  extras.filter((e) => e.include).forEach((e) => items.push({
    itemCode: '', title: clean(e.title), description: e.description, unit: 'Job',
    estimatedQuantity: 1, estimatedUnitPrice: e.amount,
    phase: phases.length ? `${String(phases.length + 1).padStart(2, '0')}. Other` : 'General',
    category: 'Miscellaneous', notes: notesPrefix
  }));
  const net = items.reduce((s, i) => s + i.estimatedQuantity * i.estimatedUnitPrice, 0);
  return { items, share, gross: round2(gross), net: round2(net) };
};

/** Compare the total to be saved with the totals written in the file: { ok, message } */
export const checkAgainstFile = (totals, net) => {
  const money = (n) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
  const closing = totals.filter((t) => t.closing);
  const near = (t) => Math.abs(t.amount - net) <= Math.max(5, net * 0.000001);
  const hit = [...closing].reverse().find(near);
  if (hit) return { ok: true, message: `Matches the file: ${hit.label} ${money(hit.amount)}` };
  if (totals.length > 1 && totals.every((t) => t.matchesLines) && near({ amount: totals.reduce((s, t) => s + t.amount, 0) })) {
    return { ok: true, message: `Matches the file: all ${totals.length} section totals agree` };
  }
  const last = closing[closing.length - 1];
  if (!last) return { ok: false, message: 'The file has no total to compare with. Check the total yourself.' };
  return { ok: false, message: `Does not match the file: ${last.label} is ${money(last.amount)}, a difference of ${money(Math.abs(last.amount - net))}` };
};
