/**
 * Society Management → Inventory (view only).
 * The plots come from the Taj ERP's database backup (TajSocietyPlot), joined with the order that holds each one.
 * Its API has no plot list, only the number of plots per type and status: Plot Types and Plot Status show those, live.
 */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const TajSocietyPlot = require('../models/tajResidencia/TajSocietyPlot');
const { preparePlots } = require('./tajSocietyPlots');
const { callTajProcedure } = require('./tajErpApi');
const { decode } = require('./tajErpValues');
const Item = require('../models/tajResidencia/TajSocietyInventoryItem');
const { paymentsInTovus } = require('./tajSocietyMaster');

const CACHE_MS = 20 * 1000;
const CLOSED = ['Merged', 'CANCELLED', 'Cancel/Refund', 'Buyback completed']; // the order no longer holds its plot
const LEAVING = ['Merger In Progress', 'Cancellation Inprogress', 'Buyback Inprogress']; // not given a plot any more
const STATUS_ORDER = ['Sold', 'Active', 'Reserve', 'Hold', 'Alloted', 'Generated', 'InActive', 'Not set'];

const naturally = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const compare = (a, b) => {
  const empty = (v) => v === null || v === undefined || v === '';
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
  return typeof a === 'number' && typeof b === 'number' ? a - b : naturally.compare(String(a), String(b));
};
const distinct = (rows, key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort(compare);

/** rows → [{ key, rows }] */
const groupBy = (rows, keyOf) => {
  const groups = new Map();
  rows.forEach((r) => {
    const key = keyOf(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  return [...groups].map(([key, list]) => ({ key, rows: list }));
};

/** Every order, and every plot with the order that holds it now */
const readOrders = async () => {
  await preparePlots();
  const [orders, details, list] = await Promise.all([
    TajSocietyOrder.find({ removedFromTajAt: null })
      .select('orderNumber orderCode status orderDate customerName block blockCode itemCode orderType plotSize plotNumber').sort({ orderNumber: -1 }).lean(),
    TajSocietyOrderDetail.find({ tajPlotId: { $ne: null } }).select('orderNumber plotStreet plotCategory listPrice').lean(),
    TajSocietyPlot.find().select('-_id tajId itemCode plotNumber sector street size type category price status isActive possession possessionDate description map sectorCode').lean()
  ]);
  const streetOf = new Map(list.filter((p) => p.itemCode).map((p) => [p.itemCode, p.street]));
  const detailOf = new Map(details.map((d) => [d.orderNumber, d]));
  const all = orders.map((o) => {
    const d = detailOf.get(o.orderNumber);
    return {
      orderNumber: o.orderNumber,
      orderCode: o.orderCode,
      customerName: o.customerName,
      status: o.status,
      orderDate: o.orderDate,
      sector: o.block,
      sectorCode: o.blockCode,
      itemCode: o.itemCode,
      plotNumber: o.plotNumber,
      size: o.plotSize,
      type: o.orderType,
      street: d?.plotStreet || (o.plotNumber && streetOf.get(o.itemCode)) || '',
      category: decode(d?.plotCategory || ''),
      price: d?.listPrice || null,
      isRead: Boolean(d)
    };
  });
  const numbered = all.filter((o) => o.plotNumber);
  const onOrders = new Map(groupBy(numbered, (o) => o.itemCode || `${o.sector}|${o.plotNumber}`).map(({ key, rows }) => {
    const open = rows.filter((o) => !CLOSED.includes(o.status));
    const holder = open[0] || rows[0]; // newest first
    const read = holder.isRead ? holder : rows.find((o) => o.isRead) || holder;
    return [key, {
      ...holder,
      street: read.street,
      category: read.category,
      price: read.price,
      isRead: read.isRead,
      isOnOrder: open.length > 0,
      otherOrders: open.slice(1).map((o) => o.orderCode).join(', ')
    }];
  }));
  // A few plot codes are used twice: the order belongs to the plot with its number
  const twice = new Set(groupBy(list, (p) => p.itemCode).filter((g) => g.rows.length > 1).map((g) => g.key));
  const used = new Set();
  const plots = list.map((p) => {
    const found = p.itemCode && onOrders.get(p.itemCode);
    const o = found && (!twice.has(p.itemCode) || (found.plotNumber === p.plotNumber && p.isActive)) && !used.has(p.itemCode) ? found : null;
    if (o) used.add(p.itemCode);
    return {
      ...(o || { orderNumber: null, orderCode: '', customerName: '', status: '', orderDate: null, isRead: false, isOnOrder: false, otherOrders: '' }),
      plotId: p.tajId,
      isActive: p.isActive,
      rawStatus: p.status,
      description: p.description || '',
      map: p.map || '',
      itemCode: p.itemCode,
      plotNumber: p.plotNumber || o?.plotNumber || '',
      sector: p.sector || o?.sector || '',
      street: p.street,
      size: p.size || o?.size || '',
      type: p.type || o?.type || '',
      category: p.category,
      price: o?.price || p.price || null,
      plotStatus: p.isActive ? p.status : `${p.status || 'No status'} (switched off)`,
      possession: p.possession,
      possessionDate: p.possessionDate
    };
  });
  // Plots on orders newer than the backup
  onOrders.forEach((o, key) => { if (!used.has(key)) plots.push({ ...o, plotStatus: 'Not in the backup', possession: '', possessionDate: null }); });
  return { orders: all, plots };
};

let saved = null;
const ordersAndPlots = () => {
  if (!saved || Date.now() - saved.at > CACHE_MS) {
    const mine = { at: Date.now(), data: readOrders() };
    mine.data.catch(() => { if (saved === mine) saved = null; });
    saved = mine;
  }
  return saved.data;
};

/** After something was changed in Tovus */
const forget = () => { saved = null; };

/** The lists kept in Tovus, with the ones no plot uses yet */
const itemsOf = (kind) => (paymentsInTovus() ? Item.find({ kind, removedAt: null }).lean() : []);
const itemColumns = () => (paymentsInTovus() ? [{ key: 'offered', label: 'For New Plots' }] : []);
const withItem = (item) => ({ itemKey: item?.code || '', offered: item ? (item.isOpen ? 'Yes' : 'No') : '', description: item?.description || '' });

/** Plots per type and status (all plots, also the unsold ones): as the Taj ERP counts them, or Tovus once it keeps them */
const tajCounts = async () => {
  if (paymentsInTovus()) {
    await preparePlots();
    const groups = await TajSocietyPlot.aggregate([{ $match: { isActive: true } }, { $group: { _id: { type: '$type', status: '$status' }, plots: { $sum: 1 } } }]);
    return groups.map((g) => ({ type: g._id.type || 'Other', status: g._id.status || 'Not set', plots: g.plots }));
  }
  const { rows } = await callTajProcedure('SP_InventoryDashBoardStats', {}, { cacheMs: 2 * 60 * 1000 });
  return rows.map((r) => ({
    type: String(r.ItemTypeTitle || 'Other').trim(),
    status: String(r.Status || '').trim() || 'Not set',
    plots: Number(r.TotalPlots) || 0
  })).filter((r) => r.plots);
};

const byStatus = (a, b) => {
  const place = (s) => (STATUS_ORDER.includes(s) ? STATUS_ORDER.indexOf(s) : STATUS_ORDER.length);
  return place(a) - place(b) || naturally.compare(a, b);
};

/** A table of the Taj ERP's counts: one row per `down`, one column per `across` */
const countTable = async (down, across, label) => {
  const counts = await tajCounts();
  const sum = (list) => list.reduce((s, c) => s + c.plots, 0);
  const names = [...new Set(counts.map((c) => c[across]))];
  names.sort(across === 'status' ? byStatus : (a, b) => sum(counts.filter((c) => c.type === b)) - sum(counts.filter((c) => c.type === a)));
  const line = (name, list) => ({
    [down]: name, ...Object.fromEntries(names.map((n, i) => [`n${i}`, sum(list.filter((c) => c[across] === n))])), total: sum(list)
  });
  const rows = groupBy(counts, (c) => c[down]).map((g) => line(g.key, g.rows));
  rows.sort(down === 'status' ? (a, b) => byStatus(a.status, b.status) : (a, b) => b.total - a.total);
  return {
    columns: [{ key: down, label }, ...names.map((n, i) => ({ key: `n${i}`, label: n, kind: 'number' })), { key: 'total', label: 'Total', kind: 'number' }],
    rows,
    totals: line('Total', counts)
  };
};

const COLUMN = {
  sector: { key: 'sector', label: 'Sector' },
  street: { key: 'street', label: 'Street' },
  plotNumber: { key: 'plotNumber', label: 'Plot No' },
  size: { key: 'size', label: 'Plot Size' },
  type: { key: 'type', label: 'Plot Type' },
  category: { key: 'category', label: 'Category' },
  plots: { key: 'plots', label: 'Plots', kind: 'number' },
  sizes: { key: 'sizes', label: 'Plot Sizes' },
  orderCode: { key: 'orderCode', label: 'Order Code', kind: 'order' },
  customerName: { key: 'customerName', label: 'Customer' },
  status: { key: 'status', label: 'Order Status', kind: 'status' }
};
/** Plots, how many of them are on an open order, and how many are not */
const ON_ORDERS = [COLUMN.plots, { key: 'onOrders', label: 'On Orders', kind: 'number' }, { key: 'free', label: 'Not on an Order', kind: 'number' }];
const countPlots = (rows) => {
  const onOrders = rows.filter((p) => p.isOnOrder).length;
  return { plots: rows.length, onOrders, free: rows.length - onOrders };
};
const pick = (...keys) => keys.map((k) => COLUMN[k]);

/**
 * Each page: build() gives its columns and rows in their usual order.
 * filters: columns with a drop-down; needsDetails: prices are complete only once they have been read from the orders.
 */
const LISTS = {
  sectors: {
    title: 'Sectors',
    build: async () => {
      const { orders, plots } = await ordersAndPlots();
      const plotsOf = new Map(groupBy(plots, (p) => p.sector).map((g) => [g.key, g.rows]));
      const ordersOf = new Map(groupBy(orders, (o) => o.sector).map((g) => [g.key, g.rows]));
      const items = await itemsOf('sector');
      const used = groupBy([...orders, ...plots].filter((o) => o.sector), (o) => o.sector);
      const unused = items.filter((i) => !used.some((u) => u.key === i.name)).map((i) => ({ key: i.name, rows: [] }));
      return {
        columns: [
          COLUMN.sector, { key: 'code', label: 'Taj ID', kind: 'number' }, { key: 'types', label: 'Plot Types' }, COLUMN.sizes,
          ...ON_ORDERS, { key: 'waiting', label: 'Orders Without a Plot No', kind: 'number' }, ...itemColumns()
        ],
        rows: [...used, ...unused].map(({ key, rows }) => ({
          ...withItem(items.find((i) => i.name === key)),
          sector: key,
          code: Number(items.find((i) => i.name === key)?.code || rows.find((o) => o.sectorCode)?.sectorCode) || null,
          types: distinct(rows, 'type').join(', '),
          sizes: distinct(rows, 'size').join(', '),
          ...countPlots(plotsOf.get(key) || []),
          waiting: ordersOf.get(key)?.filter(isWaiting).length || 0
        })).sort((a, b) => compare(a.sector, b.sector))
      };
    }
  },
  streets: {
    title: 'Streets',
    filters: ['sector'],
    build: async () => {
      const plots = (await ordersAndPlots()).plots.filter((p) => p.street);
      const [streets, sectors] = await Promise.all([itemsOf('street'), itemsOf('sector')]);
      const sectorName = new Map(sectors.map((i) => [i.code, i.name]));
      const items = new Map(streets.map((i) => [`${sectorName.get(i.sectorCode) || ''}|${i.name}`, i]));
      const used = groupBy(plots, (p) => `${p.sector}|${p.street}`);
      const unused = [...items.keys()].filter((key) => !used.some((u) => u.key === key)).map((key) => ({ key, rows: [] }));
      return {
        columns: [...pick('sector', 'street', 'sizes'), ...ON_ORDERS, ...itemColumns()],
        rows: [...used, ...unused]
          .map(({ key, rows }) => ({
            ...withItem(items.get(key)), sector: rows[0]?.sector ?? key.split('|')[0], street: rows[0]?.street ?? items.get(key).name, sizes: distinct(rows, 'size').join(', '), ...countPlots(rows)
          }))
          .sort((a, b) => compare(a.sector, b.sector) || compare(a.street, b.street))
      };
    }
  },
  categories: {
    title: 'Category',
    build: async () => {
      // A plot can have several: "Corner, Park Face"
      const each = (await ordersAndPlots()).plots.flatMap((p) => [...new Set(p.category.split(',').map((c) => c.trim()).filter(Boolean))].map((category) => ({ ...p, category })));
      const items = await itemsOf('category');
      const used = groupBy(each, (p) => p.category);
      const unused = items.filter((i) => !used.some((u) => u.key.toLowerCase() === i.name.toLowerCase())).map((i) => ({ key: i.name, rows: [] }));
      return {
        columns: [COLUMN.category, ...(items.length ? [{ key: 'percent', label: 'Adds to the Price (%)', kind: 'number' }] : []), { key: 'sectors', label: 'Sectors' }, ...ON_ORDERS, ...itemColumns()],
        rows: [...used, ...unused]
          .map(({ key, rows }) => ({ ...withItem(items.find((i) => i.name.toLowerCase() === key.toLowerCase())), percent: items.find((i) => i.name.toLowerCase() === key.toLowerCase())?.percent || 0, category: key, sectors: distinct(rows, 'sector').join(', '), ...countPlots(rows) }))
          .sort((a, b) => b.plots - a.plots)
      };
    }
  },
  'plot-types': {
    title: 'Plot Types',
    build: async () => {
      const [table, items] = await Promise.all([countTable('type', 'status', 'Plot Type'), itemsOf('type')]);
      const unused = items.filter((i) => !table.rows.some((r) => r.type === i.name)).map((i) => ({ type: i.name, total: 0 }));
      return { ...table, columns: [...table.columns, ...itemColumns()], rows: [...table.rows, ...unused].map((r) => ({ ...withItem(items.find((i) => i.name === r.type)), ...r })) };
    }
  },
  pricing: {
    title: 'Pricing',
    filters: ['sector', 'type', 'size'],
    needsDetails: true,
    build: async () => {
      const plots = (await ordersAndPlots()).plots.filter((p) => p.price);
      return {
        columns: [
          ...pick('sector', 'type', 'size'), { ...COLUMN.plots, label: 'Plots With a Price' }, { key: 'lowest', label: 'Lowest Price (Rs)', kind: 'money' }, { key: 'highest', label: 'Highest Price (Rs)', kind: 'money' },
          { key: 'latest', label: 'Latest Price (Rs)', kind: 'money' }, { key: 'latestOn', label: 'Latest Order Date', kind: 'date' }
        ],
        rows: groupBy(plots, (p) => [p.sector, p.type, p.size].join('|')).map(({ rows }) => {
          const prices = rows.map((p) => p.price);
          const last = rows.reduce((a, b) => ((b.orderDate || 0) > (a.orderDate || 0) ? b : a));
          return {
            sector: rows[0].sector, type: rows[0].type, size: rows[0].size, plots: rows.length,
            lowest: Math.min(...prices), highest: Math.max(...prices), latest: last.price, latestOn: last.orderDate
          };
        }).sort((a, b) => compare(a.sector, b.sector) || compare(a.type, b.type) || compare(a.size, b.size))
      };
    }
  },
  'map-plots': {
    title: 'On Map Plots',
    filters: ['sector', 'type', 'size', 'plotStatus', 'possession', 'status'],
    needsDetails: true,
    build: async () => ({
      columns: [
        ...pick('plotNumber', 'sector', 'street', 'size', 'type', 'category'), { key: 'plotStatus', label: 'Plot Status' }, ...(paymentsInTovus() ? [{ key: 'description', label: 'Description' }] : []), { key: 'possession', label: 'Possession' }, { key: 'price', label: 'List Price (Rs)', kind: 'money' },
        ...pick('orderCode', 'customerName', 'status'), { key: 'otherOrders', label: 'Also on Order', kind: 'warning' }
      ],
      rows: [...(await ordersAndPlots()).plots].sort((a, b) => compare(a.sector, b.sector) || compare(a.plotNumber, b.plotNumber))
    })
  },
  allotment: {
    title: 'Plot Allotment',
    filters: ['sector', 'type', 'size', 'status'],
    views: ['waiting', 'allotted'],
    build: async (view) => {
      const { orders } = await ordersAndPlots();
      const order = [...pick('orderCode', 'customerName'), { key: 'orderDate', label: 'Order Date', kind: 'date' }, ...pick('sector', 'size', 'type')];
      return view === 'allotted'
        ? { columns: [...order, ...pick('plotNumber', 'street', 'status')], rows: orders.filter((o) => o.plotNumber && !CLOSED.includes(o.status)) }
        : { columns: [...order, COLUMN.status], rows: orders.filter(isWaiting) };
    }
  },
  'plot-status': { title: 'Plot Status', build: () => countTable('status', 'type', 'Plot Status') }
};

/** An order still to be given its plot number */
function isWaiting(o) {
  return !o.plotNumber && !CLOSED.includes(o.status) && !LEAVING.includes(o.status);
}

const isList = (name) => Object.hasOwn(LISTS, name);

/** q: { view, search, sector, type, size, status, sortBy, sortDir }. Returns every matching row. */
const readList = async (name, q) => {
  if (paymentsInTovus()) await require('./tajSocietyInventoryEdit').prepare(); // required here: that file needs this one
  const list = LISTS[name];
  const view = list.views?.includes(q.view) ? q.view : list.views?.[0];
  const { columns, rows: all, totals } = await list.build(view);
  const chosen = (list.filters || []).filter((k) => q[k]);
  const words = (q.search || '').toLowerCase().split(/\s+/).filter(Boolean);
  const searched = columns.filter((c) => !['number', 'money', 'date'].includes(c.kind));
  let rows = all.filter((r) => chosen.every((k) => r[k] === q[k])
    && (!words.length || ((t) => words.every((w) => t.includes(w)))(searched.map((c) => r[c.key] ?? '').join(' ').toLowerCase())));
  const sort = columns.find((c) => c.key === q.sortBy);
  if (sort) {
    const sign = q.sortDir === 'desc' ? -1 : 1;
    const empty = (r) => [null, undefined, ''].includes(r[sort.key]);
    rows = [...rows].sort((a, b) => (empty(a) || empty(b) ? 1 : sign) * compare(a[sort.key], b[sort.key])); // empty ones last either way
  }
  return {
    title: list.title,
    columns,
    rows,
    totals: totals && !words.length ? totals : null,
    needsDetails: Boolean(list.needsDetails),
    choices: Object.fromEntries((list.filters || []).map((k) => [k, distinct(all, k)]))
  };
};

/**
 * Plots a customer can change to: every sector, type and size on the sales orders, with the list price of the newest
 * order that has one (null = none read). A guide only: the Taj ERP's API has no price list.
 */
const plotChoices = async () => {
  const { orders } = await ordersAndPlots();
  return groupBy(orders.filter((o) => o.sector && o.size), (o) => `${o.sector}|${o.type}|${o.size}`).map(({ rows }) => {
    const last = rows.find((o) => o.price);
    return {
      sector: rows[0].sector, type: rows[0].type, size: rows[0].size,
      price: last?.price || null, priceOrder: last?.orderCode || '', priceDate: last?.orderDate || null
    };
  }).sort((a, b) => compare(a.sector, b.sector) || compare(a.size, b.size));
};

module.exports = { isList, readList, plotChoices, forget, tajCounts };
