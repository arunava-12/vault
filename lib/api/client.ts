const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface ApiHealth {
  status: string;
  service: string;
  database: string;
  timestamp: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ApiErrorResponse {
  error?: string;
  message?: string;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);

  if (
    options.body !== undefined &&
    !(typeof FormData !== "undefined" && options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers,
  });

  if (!response.ok) {
    let message = `API request failed: ${response.status}`;

    try {
      const body = (await response.json()) as ApiErrorResponse;
      message = body.error ?? body.message ?? message;
    } catch {
      // Keep the HTTP status message if the response isn't JSON.
    }

    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export function getApiHealth(): Promise<ApiHealth> {
  return apiRequest<ApiHealth>("/health");
}
/**
 * Send binary data to the backend and receive a JSON response.
 * Used for encrypted Telegram file chunks.
 */
export async function apiRequestBinary<T>(
  path: string,
  body: BodyInit,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "PUT",
    credentials: "include",
    headers: {
      "Content-Type": "application/octet-stream",
    },
    body,
    signal,
  });

  if (!response.ok) {
    let message = `API request failed: ${response.status}`;

    try {
      const result = (await response.json()) as ApiErrorResponse;
      message = result.error ?? result.message ?? message;
    } catch {
      // Keep the HTTP status message.
    }

    throw new ApiError(message, response.status);
  }

  return response.json() as Promise<T>;
}


/**
 * Retrieve a binary file response without buffering it.
 * Used for streaming encrypted Telegram downloads.
 */
export async function apiDownload(
  path: string,
  signal?: AbortSignal,
): Promise<Response> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    let message = `API request failed: ${response.status}`;

    try {
      const result = (await response.json()) as ApiErrorResponse;
      message = result.error ?? result.message ?? message;
    } catch {
      // Keep the HTTP status message.
    }

    throw new ApiError(message, response.status);
  }

  return response;
}
