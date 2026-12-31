import api from '../../../services/api';
import { pakistanDay } from '../../../utils/dateUtils';

/** Credit notes, restrictions, liens, forms, inventory and order changes, once Tovus keeps them */
export const WORK_URL = '/taj-residencia/society-management/work';
export const messageOf = (err, fallback = 'Something went wrong. Try again.') => err.response?.data?.message || fallback;

const saveBlob = (blob, name) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
};
export const downloadExcel = async (path, params, name) => {
  const res = await api.get(`${WORK_URL}${path}`, { params, responseType: 'blob' });
  saveBlob(res.data, `${name}.xlsx`);
};

/** Pictures and PDFs open in a new tab, other files are downloaded */
export const openFile = async (path, name = 'file', base = WORK_URL, client = api) => {
  const tab = window.open('', '_blank');
  try {
    const { data } = await client.get(`${base}${path}`, { responseType: 'blob' });
    if (tab && /^(image|application\/pdf)/.test(data.type)) {
      const url = window.URL.createObjectURL(data);
      tab.location.href = url;
      setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } else {
      tab?.close();
      saveBlob(data, name);
    }
  } catch (err) {
    tab?.close();
    throw err;
  }
};

export const uploadForm = (values, file) => {
  const form = new FormData();
  Object.entries(values).forEach(([k, v]) => form.append(k, v ?? ''));
  if (file) form.append('file', file);
  return form;
};
export const today = () => pakistanDay();
export const percentText = (v) => `${Number((Number(v) || 0).toFixed(4))}%`;
