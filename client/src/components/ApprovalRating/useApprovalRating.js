import { useEffect, useState } from 'react';
import api from '../../services/api';

/**
 * Approval rating for the logged-in user (or, for the CEO dashboard, another user).
 * Responses are shared for a few minutes so the header chip, card and page make one request.
 */
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map(); // key -> { at, promise }

const load = (userId) => {
  const key = userId || 'me';
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const url = userId ? `/approver-ratings/user/${userId}` : '/approver-ratings/me';
  const promise = api.get(url).then((res) => res.data?.data || null);
  promise.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), promise });
  return promise;
};

export default function useApprovalRating(userId) {
  const [state, setState] = useState({ loading: true, data: null, error: null });

  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    load(userId)
      .then((data) => { if (alive) setState({ loading: false, data, error: null }); })
      .catch((err) => {
        if (alive) setState({ loading: false, data: null, error: err?.response?.data?.message || err.message });
      });
    return () => { alive = false; };
  }, [userId]);

  return state;
}

/** Does this person approve anything at all (otherwise the rating UI stays hidden)? */
export const isApprover = (data) => Boolean(
  data && ((data.rating?.actions || 0) > 0 || (data.waiting || []).length > 0)
);
