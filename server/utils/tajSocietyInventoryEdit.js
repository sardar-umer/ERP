/**
 * Inventory kept in Tovus: sectors, streets, categories, plot types, sizes and the plots themselves (InventoryController of
 * the Taj ERP). There everything is joined by code, so a new name shows everywhere; here the names are on the plots and
 * orders too and are changed with it. A plot that an order has stays "Sold" and keeps its place until it is taken off.
 */
const Item = require('../models/tajResidencia/TajSocietyInventoryItem');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const Price = require('../models/tajResidencia/TajSocietyPlotPrice');
const Plan = require('../models/tajResidencia/TajSocietyPaymentPlan');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const TransferFee = require('../models/tajResidencia/TajSocietyTransferFee');
const Lien = require('../models/tajResidencia/TajSocietyLien');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const inventory = require('./tajSocietyInventory');
const { preparePlots, preparePrices } = require('./tajSocietyPlots');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { takeOver, rowsOf, timeOf, textOf } = require('./tajSocietyTakeOver');
const { refuse, words, longText, isoDay, line, mustBeOn, readDay, readNumber, readReason, changesOf } = require('./tajSocietyCommon');

const KINDS = { sector: 'sector', street: 'street', category: 'category', type: 'plot type' };
const KEPT = 'Sectors, streets and plots are';
const STATUSES = ['Active', 'Reserve', 'Hold', 'InActive', 'Generated'];
const FIXED_TYPES = ['1', '2']; // Residential and Commercial: transfer fees and the dues go by these names
const NO_ORDER = ['Merged', 'CANCELLED', 'Cancel/Refund', 'Buyback completed'];
const lower = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Most plots of the Taj ERP point to a street of the same number in another sector: Gardenia's plots to street 17 of
 * Tulip. A new name would go to both sectors, so here each plot has the street of its own sector, made when it is missing.
 */
const streetsOfPlots = (streets, plots) => {
  const byCode = new Map(streets.map((s) => [textOf(s.CategoryCode), s]));
  const own = new Map(streets.filter((s) => s.IsActive).map((s) => [`${textOf(s.CatalogueCode)}|${lower(textOf(s.CategoryNumber))}`, textOf(s.CategoryCode)]));
  const made = [];
  const codeOf = (plot) => {
    const street = byCode.get(textOf(plot.CategoryCode));
    const sectorCode = textOf(plot.CatalogueCode);
    if (!street || !sectorCode || !textOf(street.CategoryNumber)) return '';
    const key = `${sectorCode}|${lower(textOf(street.CategoryNumber))}`;
    if (!own.has(key)) {
      own.set(key, `${sectorCode}-${textOf(street.CategoryCode)}`);
      made.push({ code: own.get(key), name: textOf(street.CategoryNumber), sectorCode });
    }
    return own.get(key);
  };
  return { codes: new Map(plots.map((p) => [p.ID, codeOf(p)])), made };
};

const prepare = async () => {
  await preparePrices();
  await preparePlots();
  await takeOver('inventory', {
    table: 'TBL_INV_Item', Model: Item,
    make: async () => {
      const [sectors, streets, categories, types, steps, development, areas, maps, plots] = await Promise.all(
        ['TBL_INV_Catalogue', 'TBL_INV_Category', 'TBL_INV_ItemDescription', 'TBL_INV_ItemType', 'TBL_INV_PlotStatus', 'TBL_INV_RefItemDevelopmentStatus', 'TBL_INV_Area', 'TBL_CRM_Map', 'TBL_INV_Item'].map(rowsOf)
      );
      const item = (kind, code, name, more = {}) => ({ filter: { kind, code: String(code) }, set: { name: textOf(name) || String(code), ...more } });
      const kept = (r) => ({ description: textOf(r.Description), isOpen: r.Status === 'Active', removedAt: r.IsActive ? null : timeOf(r.UpdatedDate || r.CreatedDate) || new Date(0) });
      return [
        ...sectors.map((r) => item('sector', r.CatalogueCode, r.CatalogueTitle, kept(r))),
        ...streets.map((r) => item('street', r.CategoryCode, r.CategoryNumber, { ...kept(r), sectorCode: textOf(r.CatalogueCode) })),
        ...streetsOfPlots(streets, plots).made.map((r) => item('street', r.code, r.name, { sectorCode: r.sectorCode })),
        ...categories.map((r) => item('category', r.ItemDescriptionCode, r.ItemDescriptionTitle, { ...kept(r), percent: Number(r.Value) || 0 })),
        ...types.map((r) => item('type', r.ItemTypeCode, r.ItemTypeTitle, kept(r))),
        ...steps.map((r) => item('possession', r.Id, r.PlotStatus, { order: r.StatusOrder })),
        ...development.map((r) => item('development', r.ID, r.DisplayName, { order: r.ID })),
        ...areas.map((r) => item('area', r.AreaID, r.Area, { order: r.AreaID })),
        ...maps.map((r) => item('map', r.ID, r.MapVersion, { order: r.MapVersion }))
      ];
    }
  });
  await takeOver('plot-fields', {
    table: 'TBL_INV_Item', Model: Plot, onlyExisting: true,
    make: async () => {
      const [items, areas, maps, streets] = await Promise.all(['TBL_INV_Item', 'TBL_INV_Area', 'TBL_CRM_Map', 'TBL_INV_Category'].map(rowsOf));
      const { codes } = streetsOfPlots(streets, items);
      const area = new Map(areas.map((a) => [a.AreaID, textOf(a.Area)]));
      const map = new Map(maps.map((m) => [m.ID, String(m.MapVersion)]));
      return items.map((i) => ({
        filter: { tajId: i.ID },
        set: { sectorCode: textOf(i.CatalogueCode), streetCode: codes.get(i.ID), description: textOf(i.Description), map: map.get(i.MapID) || '', area: area.get(i.AreaID) || '' }
      }));
    }
  });
};

const setup = async () => {
  if (!paymentsInTovus()) return { on: false };
  await prepare();
  const [items, sizes] = await Promise.all([Item.find({ removedAt: null }).select('-_id kind code name sectorCode percent isOpen order').lean(), Price.find().select('-_id code sector sectorCode type size price isActive').lean()]);
  const natural = (a, b) => a.order - b.order || a.name.localeCompare(b.name, 'en', { numeric: true });
  const of = (kind) => items.filter((i) => i.kind === kind).sort(natural);
  return {
    on: true, today: isoDay(todayInPakistan()), statuses: STATUSES, sectors: of('sector'), streets: of('street'), categories: of('category'), types: of('type'), possession: of('possession'),
    developments: of('development').map((d) => d.name), areas: of('area').map((d) => d.name), maps: of('map').map((d) => d.name),
    sizes: sizes.filter((s) => s.isActive).sort((a, b) => a.type.localeCompare(b.type) || a.size.localeCompare(b.size, 'en', { numeric: true }))
  };
};

// ─── Sectors, streets, categories, plot types ───

const sectorOf = async (code) => {
  const sector = await Item.findOne({ kind: 'sector', code: words(String(code ?? '')) || '-', removedAt: null }).lean();
  if (!sector) throw refuse(400, 'Choose the sector');
  return sector;
};
const plotsOf = async (item) => {
  if (item.kind === 'sector') return { $or: [{ sectorCode: item.code }, { sector: item.name }] };
  if (item.kind === 'type') return { type: item.name };
  if (item.kind === 'street') return { streetCode: item.code };
  return { category: { $regex: `(^|,)\\s*${item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(,|$)`, $options: 'i' } };
};

/** The new name on everything that shows it. Can be done again after a cut-off */
const rename = async (item, name) => {
  const set = (field) => ({ $set: { [field]: name } });
  const old = item.name;
  if (item.kind === 'sector') {
    await Promise.all([
      Plot.updateMany({ sectorCode: item.code }, set('sector')), Price.updateMany({ sectorCode: item.code }, set('sector')), Plan.updateMany({ catalogue: old }, set('catalogue')),
      Order.updateMany({ $or: [{ blockCode: item.code }, { block: old }] }, set('block')), Lien.updateMany({ sector: old }, set('sector'))
    ]);
  } else if (item.kind === 'type') {
    await Promise.all([
      Plot.updateMany({ type: old }, set('type')), Price.updateMany({ type: old }, set('type')), Order.updateMany({ orderType: old }, set('orderType')),
      TransferFee.updateMany({ plotType: old }, set('plotType')), Lien.updateMany({ orderType: old }, set('orderType'))
    ]);
  } else if (item.kind === 'street') {
    const ids = await Plot.distinct('tajId', { streetCode: item.code });
    await Promise.all([Plot.updateMany({ streetCode: item.code }, set('street')), OrderDetail.updateMany({ tajPlotId: { $in: ids } }, set('plotStreet'))]);
  } else {
    const plots = await Plot.find(await plotsOf(item)).select('tajId category').lean();
    for (const p of plots) {
      const category = p.category.split(',').map((c) => (lower(c) === lower(old) ? name : c.trim())).join(', ');
      await Promise.all([Plot.updateOne({ _id: p._id }, { $set: { category } }), OrderDetail.updateMany({ tajPlotId: p.tajId }, { $set: { plotCategory: category } })]);
    }
  }
};

const readItem = async (kind, body, old) => {
  if (!Object.hasOwn(KINDS, kind)) throw refuse(404, 'There is no such list');
  const name = words(body?.name);
  if (!name) throw refuse(400, `Write the ${kind === 'street' ? 'street number' : `name of the ${KINDS[kind]}`}`);
  if (kind === 'category' && name.includes(',')) throw refuse(400, 'The name of a category cannot have a comma');
  const sectorCode = kind === 'street' ? (await sectorOf(old ? old.sectorCode : body.sectorCode)).code : '';
  const same = await Item.find({ kind, sectorCode, removedAt: null, ...(old ? { _id: { $ne: old._id } } : {}) }).select('name').lean();
  if (same.some((s) => lower(s.name) === lower(name))) throw refuse(409, `The ${KINDS[kind]} ${name} already exists${kind === 'street' ? ' in this sector' : ''}`);
  return { name, description: longText(body.description, 500), isOpen: body.isOpen !== false, sectorCode };
};
const addItem = async (kind, body, user) => {
  mustBeOn(KEPT);
  await prepare();
  const values = await readItem(kind, body);
  const [code] = await nextNumbers(`inventory-${kind}`, {
    highest: async () => Math.max(0, ...(await Item.find({ kind }).select('code').lean()).map((i) => Number(i.code) || 0)), taken: (n) => Item.exists({ kind, code: { $in: n.map(String) } })
  });
  await Item.create({ ...values, kind, code: String(code), rev: 1, log: [line(user, 'Added')] });
  inventory.forget();
  return { code: String(code) };
};
const findItem = async (kind, code) => {
  await prepare();
  const item = Object.hasOwn(KINDS, kind) ? await Item.findOne({ kind, code: String(code), removedAt: null }).lean() : null;
  if (!item) throw refuse(404, 'This is not on the list any more');
  return item;
};
const editItem = async (kind, code, body, user) => {
  mustBeOn(KEPT);
  const item = await findItem(kind, code);
  await change(Item, { _id: item._id, removedAt: null }, async (old) => {
    const values = await readItem(kind, body, old);
    const note = changesOf({ name: 'Name', description: 'Description', isOpen: 'Offered for new plots' }, old, values, (v) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : v || 'empty'));
    if (!note) throw refuse(400, 'Nothing was changed');
    if (values.name !== old.name) {
      if (kind === 'category' && old.percent) throw refuse(409, `A ${old.name} plot costs ${old.percent}% more, and the price goes by this name: it cannot be changed`);
      if (kind === 'type' && FIXED_TYPES.includes(old.code)) throw refuse(409, `Transfer fees and dues go by the name ${old.name}: it cannot be changed`);
      await rename(old, values.name); // first: if this is cut off, saving again finishes it
    }
    return { ...values, log: [...(old.log || []), line(user, note)] };
  });
  inventory.forget();
  return { code: item.code };
};
const removeItem = async (kind, code, body, user) => {
  mustBeOn(KEPT);
  const reason = readReason(body?.reason);
  const item = await findItem(kind, code);
  const plots = await Plot.countDocuments({ ...(await plotsOf(item)), isActive: true });
  if (plots) throw refuse(409, `${plots.toLocaleString('en-PK')} plot${plots === 1 ? '' : 's'} still use ${item.name}`);
  if (kind === 'sector') {
    const streets = await Item.countDocuments({ kind: 'street', sectorCode: item.code, removedAt: null });
    if (streets) throw refuse(409, `${item.name} still has ${streets} street${streets === 1 ? '' : 's'}`);
  }
  if (kind === 'sector' && await Order.exists({ block: item.name, removedFromTajAt: null })) throw refuse(409, `There are orders in ${item.name}`);
  if (kind === 'type' && await Order.exists({ orderType: item.name, removedFromTajAt: null })) throw refuse(409, `There are orders for ${item.name}`);
  if (['sector', 'type'].includes(kind) && await Price.exists({ [kind]: item.name, isActive: true })) throw refuse(409, `The price list still has sizes for ${item.name}`);
  await change(Item, { _id: item._id }, (old) => ({ removedAt: new Date(), log: [...(old.log || []), line(user, `Deleted: ${reason}`)] }));
  inventory.forget();
  return { code: item.code };
};

/** A new size on the price list. Its price is changed on the price list itself */
const addSize = async (body, user) => {
  mustBeOn(KEPT);
  await prepare();
  const sector = await sectorOf(body?.sectorCode);
  const type = await Item.findOne({ kind: 'type', name: words(body.type) || '-', removedAt: null }).lean();
  if (!type) throw refuse(400, 'Choose the plot type');
  const size = words(body.size);
  if (!size) throw refuse(400, 'Write the size');
  const price = readNumber(body.price, 'price', { min: 1 });
  const processingFee = readNumber(body.processingFee, 'processing fee');
  const others = await Price.find({ sectorCode: sector.code, type: type.name }).select('size').lean();
  if (others.some((o) => lower(o.size) === lower(size))) throw refuse(409, `${size} is already on the price list of ${sector.name}, ${type.name}. Change its price there.`);
  const highest = async () => (await Price.find().select('code').lean()).reduce((n, p) => Math.max(n, Number(p.code) || 0), 0);
  const [code] = await nextNumbers('plot-size', { highest, taken: (n) => Price.exists({ code: { $in: n.map(String) } }) });
  await Price.create({ code: String(code), sector: sector.name, sectorCode: sector.code, type: type.name, size, price, processingFee, rev: 1, log: [line(user, 'Size added')] });
  return { code: String(code) };
};

// ─── Plots ───

const findPlot = async (tajId) => {
  await prepare();
  const plot = await Plot.findOne({ tajId: Number(tajId) || 0 }).lean();
  if (!plot) throw refuse(404, 'This plot is not in Tovus');
  return plot;
};
/** The order that has this plot. Plot codes repeat in the Taj ERP: the number has to be the same too */
const orderOf = (plot) => (plot.itemCode ? Order.findOne({ itemCode: plot.itemCode, plotNumber: plot.plotNumber, status: { $nin: NO_ORDER } }).sort({ orderNumber: -1 }).lean() : null);

const readPlot = async (body, old) => {
  const plotNumber = words(body?.plotNumber, 50);
  if (!plotNumber) throw refuse(400, 'Write the plot number');
  const sector = await sectorOf(body.sectorCode);
  const street = words(body.streetCode) ? await Item.findOne({ kind: 'street', code: words(body.streetCode), sectorCode: sector.code, removedAt: null }).lean() : null;
  if (!street && (words(body.streetCode) || !old || old.streetCode)) throw refuse(400, `Choose a street of ${sector.name}`);
  const size = await Price.findOne({ code: words(body.sizeCode) || '-' }).lean();
  if (!size && (words(body.sizeCode) || !old || old.sizeCode)) throw refuse(400, 'Choose the size');
  if (size && size.sectorCode !== sector.code && !(old && old.sizeCode === size.code && old.sectorCode === sector.code)) throw refuse(400, `This size is not on the price list of ${sector.name}`);
  const names = Array.isArray(body.categories) ? [...new Set(body.categories.map((c) => words(c)))] : [];
  const known = await Item.find({ kind: 'category', name: { $in: names }, removedAt: null }).select('name order code').lean();
  const before = (old?.category || '').split(',').map((c) => c.trim());
  if (names.some((n) => !known.some((k) => k.name === n) && !before.includes(n))) throw refuse(400, 'Choose the categories from the list');
  const pick = async (kind, value, label) => {
    const v = words(value);
    if (v && v !== old?.[kind] && !await Item.exists({ kind, name: v, removedAt: null })) throw refuse(400, `Choose the ${label} from the list`);
    return v;
  };
  return {
    plotNumber, sector: sector.name, sectorCode: sector.code, street: street?.name || '', streetCode: street?.code || '', category: names.join(', '),
    ...(size ? { size: size.size, sizeCode: size.code, type: size.type } : {}),
    development: await pick('development', body.development, 'development status'), area: await pick('area', body.area, 'area'), map: await pick('map', body.map, 'map version'),
    rdaNumber: words(body.rdaNumber), description: longText(body.description, 500)
  };
};
const refuseSamePlot = async ({ sector, plotNumber, sectorCode }, tajId) => {
  const key = plotNumber.toLowerCase().replace(/\s/g, '');
  const others = await Plot.find({ $or: [{ sectorCode }, { sector }], isActive: true, ...(tajId ? { tajId: { $ne: tajId } } : {}) }).select('plotNumber').lean();
  if (others.some((o) => o.plotNumber.toLowerCase().replace(/\s/g, '') === key)) throw refuse(409, `Plot ${plotNumber} already exists in ${sector}`);
};
const readStatus = (v) => { if (!STATUSES.includes(v)) throw refuse(400, 'Choose the status'); return v; };

const addPlot = async (body, user) => {
  mustBeOn(KEPT);
  await prepare();
  const values = await readPlot(body);
  const status = readStatus(body.status || 'Active');
  await refuseSamePlot(values);
  const [tajId] = await nextNumbers('plot', { highest: async () => (await Plot.findOne().sort({ tajId: -1 }).select('tajId').lean())?.tajId, taken: (n) => Plot.exists({ tajId: { $in: n } }) });
  const [{ code } = { code: 0 }] = await Plot.aggregate([
    { $group: { _id: null, code: { $max: { $convert: { input: '$itemCode', to: 'double', onError: 0, onNull: 0 } } } } }, { $project: { code: 1 } }
  ]);
  const [itemCode] = await nextNumbers('plot-code', { highest: () => code, taken: async (n) => Boolean(await Plot.exists({ itemCode: { $in: n.map(String) } })) });
  const made = await Plot.create({ ...values, status, tajId, itemCode: String(itemCode), rev: 1, log: [line(user, `Plot added, ${status}`)] });
  try {
    await refuseSamePlot(values, tajId); // somebody saved the same plot at the same moment
  } catch (err) {
    await Plot.deleteOne({ _id: made._id });
    throw err;
  }
  inventory.forget();
  return { tajId };
};

const PLOT_LABELS = {
  plotNumber: 'Plot number', sector: 'Sector', street: 'Street', size: 'Size', type: 'Type', category: 'Category', status: 'Status', development: 'Development', area: 'Area', map: 'Map version',
  rdaNumber: 'RDA number', description: 'Description'
};
/** The order shows its plot, as in the Taj ERP where both are one record */
const followOnOrder = async (order, plot) => {
  await Order.updateOne({ _id: order._id }, { $set: { plotNumber: plot.plotNumber, block: plot.sector, blockCode: plot.sectorCode, plotSize: plot.size, orderType: plot.type } });
  await OrderDetail.updateOne({ orderNumber: order.orderNumber }, { $set: { plotStreet: plot.street, plotCategory: plot.category } });
};
const changePlot = async (tajId, user, work) => {
  mustBeOn(KEPT);
  await findPlot(tajId);
  const saved = await change(Plot, { tajId: Number(tajId) }, async (plot) => {
    if (plot.bookingOrder) throw refuse(409, `Plot ${plot.plotNumber} is just being booked by order ${plot.bookingOrder}`);
    const { note, ...set } = await work(plot, await orderOf(plot));
    return { ...set, log: [...(plot.log || []), line(user, note)] };
  });
  inventory.forget();
  return { tajId: saved.tajId, plotNumber: saved.plotNumber };
};
const editPlot = (tajId, body, user) => changePlot(tajId, user, async (plot, order) => {
  if (body?.rev !== (plot.rev ?? 0)) throw refuse(409, 'Somebody else has just changed this plot. Open it again.');
  const values = await readPlot(body, plot);
  const status = body.status === plot.status ? plot.status : readStatus(body.status);
  if (order && status !== plot.status) throw refuse(409, `Plot ${plot.plotNumber} is on order ${order.orderNumber}: take it off the order first (Plot Allotment)`);
  if (values.plotNumber !== plot.plotNumber || values.sectorCode !== plot.sectorCode) await refuseSamePlot(values, plot.tajId);
  const note = changesOf(PLOT_LABELS, plot, { ...values, status });
  if (!note) throw refuse(400, 'Nothing was changed');
  if (order) await followOnOrder(order, { ...plot, ...values });
  return { ...values, status, note: order ? `${note} (also on order ${order.orderNumber})` : note };
});
/** Reserve a free plot, or make a reserved or held one free again */
const setPlotStatus = (tajId, body, user) => {
  const comments = words(body?.comments, 500);
  if (comments.length < 3) throw refuse(400, 'Write the comments');
  return changePlot(tajId, user, (plot, order) => {
    if (order) throw refuse(409, `Plot ${plot.plotNumber} is on order ${order.orderNumber}`);
    if (!plot.isActive) throw refuse(409, `Plot ${plot.plotNumber} is switched off`);
    const to = body.status;
    const allowed = to === 'Reserve' ? ['Active'] : to === 'Active' ? ['Reserve', 'Hold'] : [];
    if (!allowed.includes(plot.status)) throw refuse(409, `Plot ${plot.plotNumber} is "${plot.status}"`);
    return { status: to, description: comments, note: `${to === 'Reserve' ? 'Reserved' : 'Made free again'}: ${comments}` };
  });
};
const removePlot = (tajId, body, user) => {
  const reason = readReason(body?.reason);
  return changePlot(tajId, user, (plot, order) => {
    if (order) throw refuse(409, `Plot ${plot.plotNumber} is on order ${order.orderNumber}: it cannot be deleted`);
    if (!plot.isActive) throw refuse(409, `Plot ${plot.plotNumber} is already switched off`);
    return { isActive: false, note: `Deleted: ${reason}` };
  });
};
/** Mark Status of the Taj ERP: how far the plot is, from "Non-Developed" to "Family Living" */
const markPossession = async (tajId, body, user) => {
  mustBeOn(KEPT);
  const plot = await findPlot(tajId);
  const step = await Item.findOne({ kind: 'possession', code: words(String(body?.code ?? '')) || '-' }).lean();
  if (!step) throw refuse(400, 'Choose the status');
  const date = readDay(body.date, 'date');
  if (date > todayInPakistan()) throw refuse(400, 'The date cannot be in the future');
  const remarks = words(body.remarks, 500);
  if (plot.possession === step.name && isoDay(plot.possessionDate) === isoDay(date)) throw refuse(409, `Plot ${plot.plotNumber} already has this status`);
  return changePlot(tajId, user, (now) => ({
    // An older step entered late does not hide the newer one
    ...(now.possessionDate && now.possessionDate > date ? {} : { possession: step.name, possessionDate: date }), note: `${step.name} on ${isoDay(date)}${remarks ? `: ${remarks}` : ''}`
  }));
};

/** Everything known about a plot: as it is, its order, and what was changed here and in the Taj ERP */
const plotDetails = async (tajId) => {
  const plot = await findPlot(tajId);
  const [order, logs, tags, marks, steps, sectors] = await Promise.all([
    orderOf(plot), rowsOf('TBL_CRM_SubProductMapLog'), rowsOf('TBL_INV_ItemTagLog'), rowsOf('TBL_INV_PlotStatusDetail'), Item.find({ kind: 'possession' }).lean(), Item.find({ kind: 'sector' }).select('code name').lean()
  ]);
  const step = new Map(steps.map((s) => [s.code, s.name]));
  const sector = new Map(sectors.map((s) => [s.code, s.name]));
  const inTaj = (at, note) => ({ at: timeOf(at), byName: 'Taj ERP', note });
  const history = [
    ...logs.filter((l) => l.SubProductID === plot.tajId).map((l) => inTaj(l.CreatedDate, [
      textOf(l.NewStatus), textOf(l.NewName) && `plot ${textOf(l.NewName)}`, sector.get(textOf(l.NewCatalogCode)), textOf(l.NewRDANumber)
    ].filter(Boolean).join(', ') || 'Changed')),
    ...tags.filter((t) => plot.itemCode && [t.NewItemCode, t.OldItemCode].includes(plot.itemCode)).map((t) => inTaj(t.CreatedDateTime, `${t.NewItemCode === plot.itemCode ? 'Given to' : 'Taken off'} order ${textOf(t.OrderCode)}`)),
    ...marks.filter((m) => m.PlotID === plot.tajId).map((m) => inTaj(m.CreatedDate, [`${step.get(String(m.PlotStatusId)) || 'Status'} on ${isoDay(m.PlotStatusDate)}`, textOf(m.Remarks)].filter(Boolean).join(': '))),
    ...(plot.log || [])
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  return { plot: { ...plot, rev: plot.rev ?? 0, log: undefined }, order: order ? { orderNumber: order.orderNumber, status: order.status, customerName: order.customerName } : null, history };
};

module.exports = { setup, prepare, addItem, editItem, removeItem, addSize, addPlot, editPlot, setPlotStatus, removePlot, markPossession, plotDetails };
