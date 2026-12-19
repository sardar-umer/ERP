import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../../services/api';

/** One sales order with price, installments and payments, read from the Taj ERP when it is opened */
export default function useSocietyOrder(orderNumber) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(orderNumber));
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async (refresh = false) => {
    latest.current += 1;
    const mine = latest.current;
    setError('');
    if (!refresh) setData(null);
    if (!orderNumber) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api.get(`/taj-residencia/society-management/sales-orders/${encodeURIComponent(orderNumber)}`, {
        params: refresh ? { refresh: 1 } : {}
      });
      if (mine === latest.current) setData(res.data?.data || null);
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the sales order');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [orderNumber]);
  useEffect(() => { load(); }, [load]);

  const refresh = useCallback(() => load(true), [load]);
  return { data, loading, error, refresh };
}
