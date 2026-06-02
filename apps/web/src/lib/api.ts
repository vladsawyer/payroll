import type {
  DashboardResponse,
  InvitePreviewResponse,
  Notification,
  NotificationListResponse,
  Role,
  UserListItem,
} from '@payrollinc/shared';

/**
 * Thin typed fetch wrappers for the v1 API. Same-origin (vite proxies /api →
 * the API), cookies sent automatically. On a non-2xx, throws an `ApiError`
 * carrying the status + server message so callers can branch (e.g. 422).
 */

const BASE = '/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Spread `...init` FIRST, then set `headers` LAST so the merged object (the
  // default `content-type: application/json` plus any caller headers like
  // `If-Match`) is never clobbered by `init.headers`. Getting the order wrong
  // drops `content-type`, sending json bodies as text/plain → server 422.
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const message =
      (body && typeof body === 'object' && 'error' in body && String(body.error)) ||
      `Запрос не выполнен (${res.status})`;
    throw new ApiError(res.status, message);
  }
  return body as T;
}

/* ---- Invites (F-02) ------------------------------------------------------ */

export function previewInvite(token: string): Promise<InvitePreviewResponse> {
  return request<InvitePreviewResponse>(`/auth/invite/${encodeURIComponent(token)}`);
}

export function acceptInvite(input: {
  token: string;
  name: string;
  password: string;
}): Promise<{ userId: string; role: Role; email: string }> {
  return request('/auth/invite/accept', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function createInvite(input: { email: string; role: Role }): Promise<{
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
}> {
  return request('/auth/invite', { method: 'POST', body: JSON.stringify(input) });
}

/* ---- User administration (F-03) ------------------------------------------ */

export function listUsers(): Promise<{ users: UserListItem[] }> {
  return request<{ users: UserListItem[] }>('/users');
}

export function updateUserRole(id: string, role: Role): Promise<unknown> {
  return request(`/users/${id}`, { method: 'PATCH', body: JSON.stringify({ role }) });
}

export function setUserBanned(id: string, banned: boolean, banReason?: string): Promise<unknown> {
  return request(`/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ banned, banReason }),
  });
}

export function deleteUser(id: string): Promise<unknown> {
  return request(`/users/${id}`, { method: 'DELETE' });
}

/* ---- Notifications (F-32) ------------------------------------------------- */

/** The role-filtered feed + authoritative unread count (server binds the role). */
export function listNotifications(): Promise<NotificationListResponse> {
  return request<NotificationListResponse>('/notifications');
}

/** Mark one OWN-role notification read (idempotent; 404 for a foreign id). */
export function markNotificationRead(id: string): Promise<Notification> {
  return request<Notification>(`/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
  });
}

/* ---- FD dashboard (F-31) -------------------------------------------------- */

/** FD-only month aggregates. `month` is `YYYY-MM`; omitted ⇒ current month. */
export function getDashboard(month?: string): Promise<DashboardResponse> {
  const q = month ? `?month=${encodeURIComponent(month)}` : '';
  return request<DashboardResponse>(`/dashboard${q}`);
}
