import type { ClientRoleSelect, ClientSelect, RateType } from '@payrollinc/shared';
import { request } from '@/lib/api';

/** Client row as returned by the API (Drizzle row → camelCase JSON). */
export type Client = ClientSelect;
export type ClientRole = ClientRoleSelect;

export type CreateClientBody = {
  name: string;
  default_currency?: string;
  description?: string;
};
export type UpdateClientBody = Partial<CreateClientBody>;

export type CreateRoleBody = {
  role_name: string;
  rate_type: RateType;
  rate: string;
  currency: string;
};
export type UpdateRoleBody = Partial<CreateRoleBody>;

export const clientKeys = {
  all: ['clients'] as const,
  list: () => ['clients'] as const,
  detail: (id: string) => ['clients', id] as const,
  roles: (id: string) => ['clients', id, 'roles'] as const,
};

export function listClients(): Promise<{ clients: Client[] }> {
  return request<{ clients: Client[] }>('/clients');
}

export function getClient(id: string): Promise<Client> {
  return request<Client>(`/clients/${id}`);
}

export function createClient(body: CreateClientBody): Promise<Client> {
  return request<Client>('/clients', { method: 'POST', body: JSON.stringify(body) });
}

export function updateClient(id: string, body: UpdateClientBody): Promise<Client> {
  return request<Client>(`/clients/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

export function deleteClient(id: string): Promise<unknown> {
  return request(`/clients/${id}`, { method: 'DELETE' });
}

export function listClientRoles(id: string): Promise<{ roles: ClientRole[] }> {
  return request<{ roles: ClientRole[] }>(`/clients/${id}/roles`);
}

export function createClientRole(id: string, body: CreateRoleBody): Promise<ClientRole> {
  return request<ClientRole>(`/clients/${id}/roles`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateClientRole(
  id: string,
  roleId: string,
  body: UpdateRoleBody
): Promise<ClientRole> {
  return request<ClientRole>(`/clients/${id}/roles/${roleId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteClientRole(id: string, roleId: string): Promise<unknown> {
  return request(`/clients/${id}/roles/${roleId}`, { method: 'DELETE' });
}
