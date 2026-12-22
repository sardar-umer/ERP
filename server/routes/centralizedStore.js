const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { authMiddleware, authorize } = require('../middleware/auth');
const permissions = require('../middleware/permissions');
const UtilityCentralStore = require('../models/hr/UtilityCentralStore');
const UtilityStoreCategory = require('../models/hr/UtilityStoreCategory');
const UtilityStoreItem = require('../models/hr/UtilityStoreItem');
const Department = require('../models/hr/Department');
const Account = require('../models/finance/Account');
const FinanceHelper = require('../utils/financeHelper');
const { companyHeadMapper, missingHeadMessage, headLabel } = require('../utils/companyExpenseHead');
const { importUtilityBills2026 } = require('../utils/importUtilityBills2026');

const PlacementCompany = require('../models/hr/Company');

const loadDepartments = () =>
  Department.find({ isActive: true }).select('name code').sort({ name: 1 }).lean();

const getActorId = (req) => req.user?._id || req.user?.id;

/** Assign CSI-###### codes to catalog rows that are still missing one (legacy / seed data). */
const ensureStoreItemsHaveCodes = async (limit = 250) => {
  const blanks = await UtilityStoreItem.find({
    $or: [{ code: '' }, { code: null }, { code: { $exists: false } }]
  })
    .select('_id')
    .limit(limit)
    .lean();
  if (!blanks.length) return;
  const UtilityCentralStore = require('../models/hr/UtilityCentralStore');
  for (const row of blanks) {
    const code = await UtilityCentralStore.assignNextItemCode();
    await UtilityStoreItem.updateOne({ _id: row._id }, { $set: { code } });
  }
};

const populateItem = (q) => q
  .populate('category', 'name')
  .populate('company', 'name')
  .populate('expenseAccount', 'accountNumber name type')
  .populate('createdBy', 'firstName lastName email')
  .populate('updatedBy', 'firstName lastName email');

/** The head set on a category, else on its parent */
const categoryHead = async (categoryId) => {
  const cat = await UtilityStoreCategory.findById(categoryId).populate('parentCategory', 'chartOfAccount').lean();
  return cat?.chartOfAccount || cat?.parentCategory?.chartOfAccount || null;
};

/** An item with a company uses that company's own head (utils/companyExpenseHead) → { head } or { error } */
const headForItemCompany = async (accountId, companyId, itemName) => {
  if (!accountId || !companyId) return { head: accountId || null };
  const result = await companyHeadMapper(companyId)(accountId);
  if (result.missing) return { error: missingHeadMessage(result, `Item "${itemName}"`) };
  return { head: result.head?._id || null };
};

/** A category's head must be of the category's company, or a common one */
const categoryHeadProblem = async (accountId, companyId) => {
  if (!accountId) return null;
  const acc = await Account.findById(accountId).select('accountNumber name companyId').lean();
  if (!acc) return 'The chosen account was not found';
  if (!acc.companyId || String(acc.companyId) === String(companyId || '')) return null;
  return companyId
    ? `"${headLabel(acc)}" belongs to another company. Choose an account of the category's company.`
    : `"${headLabel(acc)}" belongs to one company. Choose that company on the category, or choose a common account.`;
};

/** Default expense account for utility items (6200). */
const ensureDefaultExpenseAccount = async () => {
  let acc = await Account.findOne({ accountNumber: FinanceHelper.ACCOUNTS.UTILITIES || '6200', isActive: true });
  if (!acc) {
    acc = await Account.findOne({ accountNumber: '6200', isActive: true });
  }
  return acc;
};

// GET store config + category tree + items (catalog for bills)
router.get(
  '/catalog',
  authMiddleware,
  async (req, res) => {
    try {
      const store = await UtilityCentralStore.getOrCreate(getActorId(req));
      await ensureStoreItemsHaveCodes(300);
      const categories = await UtilityStoreCategory.find({ isActive: true })
        .populate('company', 'name companyCode')
        .populate('parentCategory', 'name')
        .populate({
          path: 'chartOfAccount',
          select: 'name accountNumber companyId type parentAccount',
          populate: { path: 'companyId', select: 'name companyCode' }
        })
        .sort({ sortOrder: 1, name: 1 })
        .lean();
      const items = await populateItem(
        UtilityStoreItem.find({ isActive: true }).sort({ sortOrder: 1, name: 1 })
      ).lean();

      const rawExpenseAccounts = await Account.find({
        isActive: true,
        type: 'Expense'
      })
        .select('accountNumber name category companyId parentAccount')
        .sort({ accountNumber: 1 })
        .lean();

      // Deduplicate by accountNumber to prevent showing duplicate COAs from multiple companies
      const seenAccounts = new Set();
      const expenseAccounts = [];
      for (const acc of rawExpenseAccounts) {
        if (!seenAccounts.has(acc.accountNumber)) {
          seenAccounts.add(acc.accountNumber);
          expenseAccounts.push(acc);
        }
      }

      const departments = await loadDepartments();
      const companies = await PlacementCompany.find({ isActive: true }).select('name companyCode').sort({ name: 1 }).lean();
      const accounts = await Account.find({ isActive: true })
        .populate('parentAccount', 'accountNumber name')
        .select('accountNumber name type category parentAccount companyId isActive')
        .sort({ accountNumber: 1 })
        .lean();

      res.json({
        success: true,
        data: {
          store,
          categories,
          items,
          expenseAccounts,
          departments,
          companies,
          accounts,
          siteOptions: store.siteOptions || [],
          utilityTypes: store.utilityTypes || []
        }
      });
    } catch (error) {
      console.error('centralizedStore catalog:', error);
      res.status(500).json({ success: false, message: error.message || 'Failed to load catalog' });
    }
  }
);

router.get(
  '/',
  authMiddleware,
  async (req, res) => {
    try {
      const store = await UtilityCentralStore.getOrCreate(getActorId(req));
      await ensureStoreItemsHaveCodes(300);
      const categories = await UtilityStoreCategory.find()
        .populate('company', 'name companyCode')
        .populate('parentCategory', 'name')
        .populate({
          path: 'chartOfAccount',
          select: 'name accountNumber companyId type parentAccount',
          populate: { path: 'companyId', select: 'name companyCode' }
        })
        .sort({ sortOrder: 1, name: 1 })
        .lean();
      const items = await populateItem(UtilityStoreItem.find().sort({ sortOrder: 1, name: 1 }));

      const departments = await loadDepartments();
      const companies = await PlacementCompany.find({ isActive: true }).select('name companyCode').sort({ name: 1 }).lean();
      const accounts = await Account.find({ isActive: true })
        .populate('parentAccount', 'accountNumber name')
        .select('accountNumber name type category parentAccount companyId isActive')
        .sort({ accountNumber: 1 })
        .lean();

      res.json({
        success: true,
        data: {
          store,
          categories,
          items,
          departments,
          companies,
          accounts,
          siteOptions: store.siteOptions || [],
          utilityTypes: store.utilityTypes || []
        }
      });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.post(
  '/site-options',
  permissions.checkSubRolePermission('general', 'centralized_store', 'update'),
  async (req, res) => {
    try {
      const name = String(req.body.name || '').trim();
      if (!name) {
        return res.status(400).json({ success: false, message: 'Site name is required' });
      }
      const store = await UtilityCentralStore.getOrCreate(getActorId(req));
      const options = [...(store.siteOptions || [])];
      if (!options.some((s) => s.toLowerCase() === name.toLowerCase())) {
        options.push(name);
        options.sort((a, b) => a.localeCompare(b));
        store.siteOptions = options;
        store.updatedBy = getActorId(req);
        await store.save();
      }
      res.json({ success: true, data: { siteOptions: store.siteOptions } });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.post(
  '/utility-types',
  permissions.checkSubRolePermission('general', 'centralized_store', 'update'),
  async (req, res) => {
    try {
      const name = String(req.body.name || '').trim();
      if (!name) {
        return res.status(400).json({ success: false, message: 'Type name is required' });
      }
      const store = await UtilityCentralStore.getOrCreate(getActorId(req));
      const types = [...(store.utilityTypes || [])];
      if (!types.some((s) => s.toLowerCase() === name.toLowerCase())) {
        types.push(name);
        types.sort((a, b) => a.localeCompare(b));
        store.utilityTypes = types;
        store.updatedBy = getActorId(req);
        await store.save();
      }
      res.json({ success: true, data: { utilityTypes: store.utilityTypes } });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.put(
  '/',
  permissions.checkSubRolePermission('general', 'centralized_store', 'update'),
  async (req, res) => {
    try {
      const store = await UtilityCentralStore.getOrCreate(getActorId(req));
      if (req.body.name) store.name = String(req.body.name).trim();
      if (req.body.isActive !== undefined) store.isActive = Boolean(req.body.isActive);
      store.updatedBy = getActorId(req);
      await store.save();
      res.json({ success: true, data: store });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Categories
router.post(
  '/categories',
  permissions.checkSubRolePermission('general', 'centralized_store', 'create'),
  async (req, res) => {
    try {
      const { name, description, sortOrder, parentCategory, chartOfAccount, company } = req.body;
      if (!name?.trim()) {
        return res.status(400).json({ success: false, message: 'Category name is required' });
      }
      if (!parentCategory && !chartOfAccount) {
        return res.status(400).json({ success: false, message: 'Chart of Account is required for top-level categories' });
      }
      const headProblem = await categoryHeadProblem(chartOfAccount, company);
      if (headProblem) return res.status(400).json({ success: false, message: headProblem });
      let cat = await UtilityStoreCategory.create({
        name: name.trim(),
        description: description || '',
        sortOrder: Number(sortOrder) || 0,
        parentCategory: parentCategory || null,
        chartOfAccount: chartOfAccount || null,
        company: company || null,
        createdBy: getActorId(req),
        updatedBy: getActorId(req)
      });
      cat = await UtilityStoreCategory.findById(cat._id)
        .populate('company', 'name companyCode')
        .populate('parentCategory', 'name')
        .populate({
          path: 'chartOfAccount',
          select: 'name accountNumber companyId type parentAccount',
          populate: { path: 'companyId', select: 'name companyCode' }
        });
      res.status(201).json({ success: true, data: cat });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ success: false, message: 'Category name already exists' });
      }
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.put(
  '/categories/:id',
  permissions.checkSubRolePermission('general', 'centralized_store', 'update'),
  async (req, res) => {
    try {
      let cat = await UtilityStoreCategory.findById(req.params.id);
      if (!cat) return res.status(404).json({ success: false, message: 'Category not found' });
      if (req.body.name) cat.name = String(req.body.name).trim();
      if (req.body.description !== undefined) cat.description = req.body.description;
      if (req.body.sortOrder !== undefined) cat.sortOrder = Number(req.body.sortOrder) || 0;
      if (req.body.isActive !== undefined) cat.isActive = Boolean(req.body.isActive);
      if (req.body.parentCategory !== undefined) cat.parentCategory = req.body.parentCategory || null;
      if (req.body.chartOfAccount !== undefined) cat.chartOfAccount = req.body.chartOfAccount || null;
      if (req.body.company !== undefined) cat.company = req.body.company || null;
      if (cat.isModified('chartOfAccount') || cat.isModified('company')) {
        const headProblem = await categoryHeadProblem(cat.chartOfAccount, cat.company);
        if (headProblem) return res.status(400).json({ success: false, message: headProblem });
      }
      
      if (!cat.parentCategory && !cat.chartOfAccount) {
        return res.status(400).json({ success: false, message: 'Chart of Account is required for top-level categories' });
      }

      cat.updatedBy = getActorId(req);
      await cat.save();
      cat = await UtilityStoreCategory.findById(cat._id)
        .populate('company', 'name companyCode')
        .populate('parentCategory', 'name')
        .populate({
          path: 'chartOfAccount',
          select: 'name accountNumber companyId type parentAccount',
          populate: { path: 'companyId', select: 'name companyCode' }
        });
      res.json({ success: true, data: cat });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.delete(
  '/categories/:id',
  permissions.checkSubRolePermission('general', 'centralized_store', 'delete'),
  async (req, res) => {
    try {
      async function getDescendantCategoryIds(id) {
        let ids = [id];
        const children = await UtilityStoreCategory.find({ parentCategory: id }, '_id');
        for (let child of children) {
          ids = ids.concat(await getDescendantCategoryIds(child._id));
        }
        return ids;
      }
      
      const categoryIdsToDelete = await getDescendantCategoryIds(req.params.id);

      // Delete all items in these categories
      await UtilityStoreItem.deleteMany({ category: { $in: categoryIdsToDelete } });

      // Delete the categories
      await UtilityStoreCategory.deleteMany({ _id: { $in: categoryIdsToDelete } });

      res.json({ success: true, message: 'Category, subcategories, and all associated items deleted' });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Items
router.post(
  '/items',
  permissions.checkSubRolePermission('general', 'centralized_store', 'create'),
  async (req, res) => {
    try {
      const {
        category, name, code, utilityType, meterNumber, referenceNumber, location, company, department,
        expenseAccount, defaultAmount, description, sortOrder
      } = req.body;
      if (!category || !name?.trim()) {
        return res.status(400).json({ success: false, message: 'Category and item name are required' });
      }
      let expenseAccountId = expenseAccount;
      if (!expenseAccountId) {
        // Fallback to Category/Subcategory COA first
        expenseAccountId = await categoryHead(category);
        if (!expenseAccountId) {
          const def = await ensureDefaultExpenseAccount();
          if (!def) {
            return res.status(400).json({ success: false, message: 'Expense account 6200 not found in Chart of Accounts' });
          }
          expenseAccountId = def._id;
        }
      }
      const own = await headForItemCompany(expenseAccountId, company, name.trim());
      if (own.error) return res.status(400).json({ success: false, message: own.error });
      expenseAccountId = own.head;
      const item = await UtilityStoreItem.create({
        category,
        name: name.trim(),
        code: code || '',
        utilityType: utilityType || 'Electricity',
        meterNumber: meterNumber || '',
        referenceNumber: referenceNumber || '',
        location: location || '',
        company: company || null,
        department: department || '',
        expenseAccount: expenseAccountId,
        defaultAmount: Number(defaultAmount) || 0,
        description: description || '',
        sortOrder: Number(sortOrder) || 0,
        createdBy: getActorId(req),
        updatedBy: getActorId(req)
      });
      const populated = await populateItem(UtilityStoreItem.findById(item._id));
      res.status(201).json({ success: true, data: populated });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(400).json({ success: false, message: 'Item name already exists in this category' });
      }
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.put(
  '/items/:id',
  permissions.checkSubRolePermission('general', 'centralized_store', 'update'),
  async (req, res) => {
    try {
      const item = await UtilityStoreItem.findById(req.params.id);
      if (!item) return res.status(404).json({ success: false, message: 'Item not found' });
      const fields = [
        'name', 'code', 'utilityType', 'meterNumber', 'referenceNumber', 'location', 'company', 'department',
        'description', 'defaultAmount', 'sortOrder', 'isActive', 'category', 'expenseAccount'
      ];
      const categoryChanged = req.body.category !== undefined && String(req.body.category) !== String(item.category);
      fields.forEach((f) => {
        if (req.body[f] !== undefined) item[f] = req.body[f];
      });
      if (!item.company) item.company = null;
      if (req.body.name) item.name = String(req.body.name).trim();
      // No head chosen, or the item moved to another category without one: take the category's head
      const headCleared = req.body.expenseAccount === null || req.body.expenseAccount === '';
      if (headCleared || (categoryChanged && !req.body.expenseAccount)) {
        item.expenseAccount = await categoryHead(item.category);
      }
      if (['company', 'category', 'expenseAccount'].some((f) => req.body[f] !== undefined)) {
        const own = await headForItemCompany(item.expenseAccount, item.company, item.name);
        if (own.error) return res.status(400).json({ success: false, message: own.error });
        item.expenseAccount = own.head;
      }
      item.updatedBy = getActorId(req);
      await item.save();
      const populated = await populateItem(UtilityStoreItem.findById(item._id));
      res.json({ success: true, data: populated });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

router.delete(
  '/items/:id',
  permissions.checkSubRolePermission('general', 'centralized_store', 'delete'),
  async (req, res) => {
    try {
      await UtilityStoreItem.findByIdAndDelete(req.params.id);
      res.json({ success: true, message: 'Item deleted' });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

/** Import IESCO, SNGPL, PTCL-Nayatel, CDA Water from bundled 2026 utility bills data */
router.post(
  '/import-utility-2026',
  permissions.checkSubRolePermission('general', 'centralized_store', 'create'),
  async (req, res) => {
    try {
      const replace = Boolean(req.body?.replace);
      const result = await importUtilityBills2026({
        actorId: getActorId(req),
        replace
      });
      const itemCount = result.itemsCreated + result.itemsUpdated;
      res.json({
        success: true,
        message: `Imported 2026 utility data. ${result.categoriesCreated} category(ies), ${itemCount} item(s) saved.`,
        data: result
      });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

/** Seed categories (Electricity, Gas, …) each with Meter 1, Meter 2, Meter 3 items */
router.post(
  '/seed-defaults',
  permissions.checkSubRolePermission('general', 'centralized_store', 'create'),
  async (req, res) => {
    try {
      const actorId = getActorId(req);
      await UtilityCentralStore.getOrCreate(actorId);

      const resolveAccount = async (accountNumber, fallback) => {
        const num = accountNumber || fallback;
        let acc = await Account.findOne({ accountNumber: String(num), isActive: true });
        if (!acc && fallback) acc = await Account.findOne({ accountNumber: String(fallback), isActive: true });
        return acc;
      };

      const def6200 = await resolveAccount('6200');
      if (!def6200) {
        return res.status(400).json({ success: false, message: 'Create expense account 6200 in Chart of Accounts first' });
      }
      const acc6100 = (await resolveAccount('6100')) || def6200;
      const acc6400 = (await resolveAccount('6400')) || def6200;
      const acc6300 = (await resolveAccount('6300')) || def6200;

      // Flatten legacy hierarchy (old parentCategory / "Utilities" bucket)
      await UtilityStoreCategory.collection.updateMany(
        { parentCategory: { $exists: true, $ne: null } },
        { $unset: { parentCategory: '' } }
      );
      const legacyUtilities = await UtilityStoreCategory.findOne({ name: /^utilities$/i });
      if (legacyUtilities) {
        await UtilityStoreItem.deleteMany({ category: legacyUtilities._id });
        await UtilityStoreCategory.findByIdAndDelete(legacyUtilities._id);
      }
      const oldRepairName = await UtilityStoreCategory.findOne({ name: 'Repair & Maintenance Head Office' });
      if (oldRepairName && !(await UtilityStoreCategory.findOne({ name: 'Repair & Maintenance' }))) {
        oldRepairName.name = 'Repair & Maintenance';
        await oldRepairName.save();
      }

      const CATEGORY_SEED = [
        { name: 'Electricity', utilityType: 'Electricity', sortOrder: 1, expenseAccount: def6200._id, meterCount: 3 },
        { name: 'Gas', utilityType: 'Gas', sortOrder: 2, expenseAccount: def6200._id, meterCount: 3 },
        { name: 'Water', utilityType: 'Water', sortOrder: 3, expenseAccount: def6200._id, meterCount: 3 },
        { name: 'Vehicles', utilityType: 'Other', sortOrder: 4, expenseAccount: acc6300._id, meterCount: 3 },
        { name: 'Rent', utilityType: 'Rent', sortOrder: 5, expenseAccount: acc6100._id, meterCount: 1, site: 'Head Office' },
        { name: 'Repair & Maintenance', utilityType: 'Maintenance', sortOrder: 6, expenseAccount: acc6400._id, meterCount: 2, site: 'Head Office' }
      ];

      const METER_NAMES = ['Meter 1', 'Meter 2', 'Meter 3'];
      let categoriesCreated = 0;
      let itemsCreated = 0;

      for (const catDef of CATEGORY_SEED) {
        let category = await UtilityStoreCategory.findOne({ name: catDef.name });
        if (!category) {
          category = await UtilityStoreCategory.create({
            name: catDef.name,
            description: '',
            sortOrder: catDef.sortOrder,
            createdBy: actorId,
            updatedBy: actorId
          });
          categoriesCreated += 1;
        }

        const meterCount = Math.min(Math.max(catDef.meterCount || 3, 1), 3);
        for (let i = 0; i < meterCount; i += 1) {
          const itemName = METER_NAMES[i];
          const meterNumber = String(i + 1);
          const exists = await UtilityStoreItem.findOne({ category: category._id, name: itemName });
          if (!exists) {
            await UtilityStoreItem.create({
              category: category._id,
              name: itemName,
              utilityType: catDef.utilityType,
              meterNumber,
              location: catDef.site || 'Main Office',
              company: null,
              expenseAccount: catDef.expenseAccount,
              defaultAmount: 0,
              description: '',
              sortOrder: i + 1,
              createdBy: actorId,
              updatedBy: actorId
            });
            itemsCreated += 1;
          }
        }
      }

      res.json({
        success: true,
        message: `Defaults ready. ${categoriesCreated} category(ies) and ${itemsCreated} meter item(s) added.`,
        data: { categoriesCreated, itemsCreated }
      });
    } catch (error) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

module.exports = router;
