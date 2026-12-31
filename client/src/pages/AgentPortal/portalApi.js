import axios from 'axios';
import api from '../../services/api';

/** The Agent Portal's own sign-in: it is kept apart from a Tovus user who works in the same browser */
const TOKEN = 'agentPortalToken';
export const getToken = () => { try { return localStorage.getItem(TOKEN); } catch { return null; } };
export const setToken = (token) => { try { if (token) localStorage.setItem(TOKEN, token); else localStorage.removeItem(TOKEN); } catch { /* storage blocked: signed in until the page is closed */ } };

const portalApi = axios.create({ baseURL: `${api.defaults.baseURL}/agent-portal`, timeout: 60000 });
let onSignedOut = () => {};
export const whenSignedOut = (fn) => { onSignedOut = fn; };
portalApi.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
portalApi.interceptors.response.use((res) => res, (err) => {
  if (err.response?.status === 401 && err.config?.url !== '/login') { setToken(null); onSignedOut(); }
  return Promise.reject(err);
});
export default portalApi;
