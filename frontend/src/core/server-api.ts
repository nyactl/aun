/** A failed request to lantern's own server. */
export class ServerError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ServerError';
    this.status = status;
  }
}

/** Typed access to the endpoints of lantern's own server. */
export interface ServerApi {
  get<Result>(path: string): Promise<Result>;
  post<Result>(path: string, body: unknown): Promise<Result>;
}

async function request<Result>(path: string, init: RequestInit): Promise<Result> {
  const response = await fetch(path, { ...init, credentials: 'same-origin' });
  if (!response.ok) {
    throw new ServerError(response.status, (await response.text()).trim() || response.statusText);
  }
  return (await response.json()) as Result;
}

export const serverApi: ServerApi = {
  get: (path) => request(path, { method: 'GET' }),
  post: (path, body) =>
    request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
};
