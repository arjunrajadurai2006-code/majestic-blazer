function resolveApiBase() {
  const raw = (import.meta.env.VITE_API_URL || '').trim();

  if (!raw) {
    // If running in browser on unified custom domain, use relative same-origin /api
    if (typeof window !== 'undefined') {
      const host = window.location.hostname;
      if (
        host === 'majesticblazer.com' ||
        host === 'www.majesticblazer.com' ||
        host === 'majesticblazer.in' ||
        host === 'www.majesticblazer.in'
      ) {
        return '/api';
      }

      // On standalone production hosts (e.g. majestic-blazer-miup.vercel.app), default to Render backend
      const isLocalHost =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        /^10\.\d+\.\d+\.\d+$/.test(host) ||
        /^192\.168\.\d+\.\d+$/.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
        host.endsWith('.local');
      if (!isLocalHost) {
        return 'https://majestic-blazer.onrender.com/api';
      }
    }
    return '/api';
  }

  let base = raw;
  // If user omitted http/https and relative slash (e.g. "majestic-blazer-production.up.railway.app")
  if (!base.startsWith('http://') && !base.startsWith('https://') && !base.startsWith('/')) {
    base = `https://${base}`;
  }

  // Remove trailing slashes
  base = base.replace(/\/+$/, '');

  // If it's an absolute URL and doesn't end with /api, ensure /api is appended
  if ((base.startsWith('http://') || base.startsWith('https://')) && !base.endsWith('/api')) {
    base = `${base}/api`;
  }

  return base;
}

const TOKEN_KEY = 'mb_admin_token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
  },
};

export const API_BASE = resolveApiBase();
export const getApiUrl = (path) => {
  let cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE.endsWith('/api') && cleanPath.startsWith('/api/')) {
    cleanPath = cleanPath.slice(4);
  }
  return `${API_BASE}${cleanPath}`;
};

export async function api(path, { method = 'GET', body, headers: customHeaders = {}, auth = true } = {}) {
  const headers = { ...customHeaders };
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body && !isFormData && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const token = tokenStore.get();
  if (auth && token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;

  const url = path.startsWith('http') ? path : getApiUrl(path);

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: isFormData ? body : (body ? JSON.stringify(body) : undefined),
    });
  } catch (networkErr) {
    throw new Error(`Unable to connect to the Majestic Blazer service: ${networkErr.message}. Please check your connection.`);
  }

  const contentType = res.headers.get('content-type') || '';
  let json = {};
  if (contentType.includes('application/json')) {
    json = await res.json().catch(() => ({}));
  } else {
    // Non-JSON response (e.g. HTML 502/503 from edge or SPA rewrite)
    if (!res.ok) {
      throw new Error(`Service temporarily unavailable (HTTP ${res.status}). Please try again shortly.`);
    }
    throw new Error('API route returned invalid response format. Please verify server connectivity.');
  }

  if (!res.ok) {
    if (res.status === 401 && auth) {
      tokenStore.clear();
      window.dispatchEvent(new Event('mb_auth_expired'));
    }
    const message = json.message || (json.details && json.details[0]?.message) || `Request failed with status ${res.status}`;
    const error = new Error(message);
    error.status = res.status;
    error.details = json.details;
    throw error;
  }
  return json;
}

api.get = (path, opts = {}) => api(path, { ...opts, method: 'GET' });
api.post = (path, body, opts = {}) => api(path, { ...opts, method: 'POST', body });
api.put = (path, body, opts = {}) => api(path, { ...opts, method: 'PUT', body });
api.patch = (path, body, opts = {}) => api(path, { ...opts, method: 'PATCH', body });
api.delete = (path, opts = {}) => api(path, { ...opts, method: 'DELETE' });
api.getApiUrl = getApiUrl;

async function fetchAuthenticatedBlob(path, fallbackFilename = 'document.pdf') {
  const token = tokenStore.get();
  if (!token) {
    throw new Error('Authentication required. Please sign in again.');
  }

  const headers = { Authorization: `Bearer ${token}` };
  const url = path.startsWith('http') ? path : getApiUrl(path);
  let res;
  try {
    res = await fetch(url, { headers });
  } catch (networkErr) {
    throw new Error(`Unable to load file: ${networkErr.message}`);
  }

  if (!res.ok) {
    let message = res.status === 401
      ? 'Session expired or invalid. Please sign in again.'
      : `Request failed (HTTP ${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.message) message = errJson.message;
    } catch {
      // non-JSON response
    }
    if (res.status === 401) {
      tokenStore.clear();
      window.dispatchEvent(new Event('mb_auth_expired'));
    }
    const error = new Error(message);
    error.status = res.status;
    throw error;
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.message || 'Unexpected JSON response while loading PDF.');
  }

  const blob = await res.blob();
  if (!blob || blob.size === 0) {
    throw new Error('Received empty file from server.');
  }

  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const fileName = match?.[1] || fallbackFilename;

  return { blob, fileName, blobUrl: window.URL.createObjectURL(blob) };
}

api.fetchBlob = fetchAuthenticatedBlob;

api.download = async (path, fallbackFilename = 'document.pdf') => {
  const { fileName, blobUrl } = await fetchAuthenticatedBlob(path, fallbackFilename);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000);
};

export const resolveMediaUrl = (url) => {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/api/') || url.startsWith('/uploads/')) {
    if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
      try {
        return `${new URL(API_BASE).origin}${url}`;
      } catch {
        return url;
      }
    }
  }
  return url;
};

export const uploadImage = async (file) => {
  const formData = new FormData();
  formData.append('image', file);
  return api.post('/upload', formData);
};
