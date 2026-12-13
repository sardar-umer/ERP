import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../services/api';

const STORAGE_KEY = 'financeSelectedCompanyId';
// Default company: the historical one that owns legacy records (same rule as the server's isHistoricalCompany)
const HISTORICAL_NAME_RE = /^\s*sardar\s+group\s+of\s+companies\s*\(\s*(private|pvt\.?)\s*\)\s*(limited|ltd\.?)\s*$/i;

const FinanceCompanyContext = createContext({
  companies: [],
  selectedCompany: null,
  selectedCompanyId: '',
  loading: true,
  setSelectedCompanyId: () => {},
  refreshCompanies: async () => {}
});

export const FinanceCompanyProvider = ({ children }) => {
  const [companies, setCompanies] = useState([]);
  const [selectedCompanyId, setSelectedCompanyIdState] = useState('');
  const [loading, setLoading] = useState(true);

  const refreshCompanies = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get('/finance/companies', { params: { status: 'active' } });
      const list = response.data?.data || [];
      setCompanies(list);

      const storedId = localStorage.getItem(STORAGE_KEY) || '';
      const storedExists = list.some((row) => String(row._id) === storedId);
      const historical = list.find(
        (row) => HISTORICAL_NAME_RE.test(String(row.name || ''))
      );
      // Prefer a real company id; do not keep a stale "all" unless explicitly still desired
      let fallbackId;
      if (storedExists) {
        fallbackId = storedId;
      } else if (storedId === 'all') {
        fallbackId = String(historical?._id || list[0]?._id || 'all');
      } else {
        fallbackId = String(historical?._id || list[0]?._id || 'all');
      }

      setSelectedCompanyIdState(fallbackId);
      if (fallbackId && fallbackId !== 'all') {
        localStorage.setItem(STORAGE_KEY, fallbackId);
      } else if (fallbackId === 'all') {
        localStorage.setItem(STORAGE_KEY, 'all');
      }
    } catch {
      setCompanies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCompanies();
  }, [refreshCompanies]);

  const setSelectedCompanyId = useCallback((companyId) => {
    const next = String(companyId || '');
    setSelectedCompanyIdState(next);
    if (next) {
      localStorage.setItem(STORAGE_KEY, next);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  const selectedCompany = useMemo(
    () => companies.find((row) => String(row._id) === String(selectedCompanyId)) || null,
    [companies, selectedCompanyId]
  );

  const value = useMemo(
    () => ({
      companies,
      selectedCompany,
      selectedCompanyId,
      loading,
      setSelectedCompanyId,
      refreshCompanies
    }),
    [companies, selectedCompany, selectedCompanyId, loading, setSelectedCompanyId, refreshCompanies]
  );

  return (
    <FinanceCompanyContext.Provider value={value}>
      {children}
    </FinanceCompanyContext.Provider>
  );
};

export const useFinanceCompany = () => useContext(FinanceCompanyContext);

export default FinanceCompanyContext;
