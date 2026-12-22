/** All plots, from the Taj ERP's database backup. The file holds no customer details. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const TajSocietyPlot = require('../models/tajResidencia/TajSocietyPlot');

const FILE = path.join(__dirname, 'tajSocietyPlotData.json.gz');

const importPlots = async () => {
  const { asOf, keys, rows } = JSON.parse(zlib.gunzipSync(await fs.promises.readFile(FILE)).toString('utf8'));
  const day = new Date(`${asOf}T00:00:00Z`);
  // Plots already here, from this backup or a newer one, stay as they are
  const plots = rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]])));
  if (await TajSocietyPlot.countDocuments({ asOf: { $gte: day } }) >= rows.length) {
    // Filled before the size codes were in the file: only those are added, a plot sold in Tovus stays sold
    if (await TajSocietyPlot.exists({ sizeCode: { $exists: false } })) {
      await TajSocietyPlot.bulkWrite(plots.map(({ tajId, sizeCode }) => ({ updateOne: { filter: { tajId, sizeCode: { $exists: false } }, update: { $set: { sizeCode } } } })), { ordered: false });
    }
    return 0;
  }
  await TajSocietyPlot.init();
  for (let i = 0; i < plots.length; i += 2000) {
    await TajSocietyPlot.bulkWrite(plots.slice(i, i + 2000).map(({ tajId, possessionDate, ...p }) => ({
      updateOne: {
        filter: { tajId },
        update: { $set: { ...p, possessionDate: possessionDate ? new Date(`${possessionDate}T00:00:00Z`) : null, asOf: day } },
        upsert: true
      }
    })), { ordered: false });
  }
  return plots.length;
};

let ready = null;
/** The first use on a server fills the table */
const preparePlots = () => {
  ready = ready || importPlots().catch((err) => { ready = null; throw err; });
  return ready;
};

module.exports = { preparePlots };
