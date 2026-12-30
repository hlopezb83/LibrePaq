import { fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

export function request<T>(...args: Parameters<typeof fetchWithTimeout>): Promise<T> {
  return fetchWithTimeout(...args).then(handleResponse<T>);
}

export function jsonHeaders(headers = getAuthHeaders()) {
  return { 'Content-Type': 'application/json', ...headers };
}

export function jsonBody(method: 'POST' | 'PUT' | 'PATCH', body: unknown, headers: Record<string, string> = {}) {
  return {
    method,
    headers: jsonHeaders(headers),
    body: JSON.stringify(body)
  };
}
