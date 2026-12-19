// Staff portal API client. The session is an HttpOnly cookie set by /api/staff/login;
// every request also sends "X-Staff: 1" (required by the API for changes, blocks CSRF).
import { apiBase } from '../app/lib/freeCourse';

/** accounts: payments only (registrations, dues, cash, money reports) */
export type Role = 'admin' | 'trainer' | 'accounts';
export type StaffAccess = { id: number; courseId: number; courseTitle: string; courseSlug: string; batch: string | null };

export type StaffUser = {
  id: number;
  username: string;
  name: string;
  role: Role;
  phone?: string | null;
  email?: string | null;
  photoUrl?: string | null;
  /** Courses (and batches) assigned to a trainer; empty = sees every course */
  access?: StaffAccess[];
  /** True when the trainer only sees the courses in `access` */
  limited?: boolean;
};

/** Fired when the staff session has ended, so the portal can show the login screen. */
export const STAFF_EXPIRED = 'staff:session-expired';

export async function staffFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Staff': '1', ...(init.headers || {}) },
      signal: init.signal ?? AbortSignal.timeout(60000),
    });
  } catch {
    throw new Error('Cannot reach the server. Check the internet connection and try again.');
  }
  if (!res.ok) {
    const data = await res.clone().json().catch(() => ({} as { error?: string }));
    if (res.status === 401 && !path.startsWith('/api/staff/login') && !path.startsWith('/api/staff/setup')) {
      window.dispatchEvent(new Event(STAFF_EXPIRED));
    }
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return res;
}

export async function staffApi<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await staffFetch(path, {
    method: init.method || 'GET',
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return (await res.json()) as T;
}

export const fmtDateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';

/**
 * Upload a file as the raw request body, reporting progress (fetch cannot report upload progress).
 * Resolves with the JSON response; rejects with the server's error message.
 */
export function uploadFile<T = unknown>(path: string, file: File, onProgress?: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${apiBase}${path}`);
    xhr.setRequestHeader('X-Staff', '1');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: { error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON (e.g. a proxy error page) */
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      if (xhr.status === 401) window.dispatchEvent(new Event(STAFF_EXPIRED));
      if (xhr.status === 413) return reject(new Error('The file is too large.'));
      reject(new Error(data.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('Upload failed. Check the internet connection and try again.'));
    xhr.send(file);
  });
}

export const fmtSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
