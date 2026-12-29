/** fetch() that says what went wrong in plain words. The browser's own text is only "Failed to fetch". */
const send = (input: string, init?: RequestInit) =>
  fetch(input, init).catch(() => {
    throw Error("We couldn’t reach the restaurant. Check your connection and try again.");
  });

/** Attaches the anti-forgery token to every browser POST. */
export async function apiFetch(input: string, init?: RequestInit, again = true): Promise<Response> {
  if (init?.method?.toUpperCase() !== "POST") return send(input, init);
  if (new URL(input, location.href).origin !== location.origin) throw Error("Unexpected API origin.");
  const secure = location.protocol === "https:";
  const name = secure ? "__Host-orchid_csrf" : "orchid_dev_csrf";
  const cookie = document.cookie.split("; ").find((entry) => entry.startsWith(`${name}=`));
  const token = cookie?.slice(name.length + 1) || crypto.randomUUID();
  if (!cookie) document.cookie = `${name}=${token}; Path=/; SameSite=Strict${secure ? "; Secure" : ""}`;
  const headers = new Headers(init.headers);
  headers.set("X-Orchid-CSRF", token);
  const response = await send(input, { ...init, headers });
  // The server refuses a POST that arrives without its cookie, and then it has changed nothing. Trying once more is
  // safe, and a guest at the table is not told to refresh the page.
  if (again && response.status === 403 && (await response.clone().json().catch(() => null))?.code === "request_refused")
    return apiFetch(input, init, false);
  return response;
}

export const errorMessage = (caught: unknown) =>
  caught instanceof Error ? caught.message : "Something went wrong. Please try again.";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Guest calls. Without a body this is a read. The table token travels in a header, never in the address. */
export async function guestApi<T>(token: string, action: string, body?: Record<string, unknown>): Promise<T> {
  const response = await apiFetch(body ? "/api/restaurant" : `/api/restaurant?action=${encodeURIComponent(action)}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify({ action, ...body }) : undefined,
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw Error("The restaurant service is temporarily unavailable. Please try again.");
  }
  if (!response.ok)
    throw new ApiError(payload.error || "Something went wrong. Please try again.", response.status, payload);
  return payload;
}

/** Reservation calls. Always POST, so names and codes never appear in an address or log. */
export async function bookingApi<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const response = await apiFetch("/api/restaurant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
    cache: "no-store",
  });
  const payload = await response.json();
  if (!response.ok)
    throw new ApiError(payload.error || "Could not complete the request. Try again.", response.status, payload);
  return payload;
}

/** Staff calls. Reads are GET, changes are POST. The staff cookie travels with the request. */
export async function staffApi<T>(action: string, body?: Record<string, unknown>): Promise<T> {
  const response = await apiFetch(body ? "/api/restaurant" : `/api/restaurant?action=${action}`, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify({ action, ...body }) : undefined,
  });
  const payload = await response.json();
  if (!response.ok)
    throw new ApiError(payload.error || "The request could not be completed.", response.status, payload);
  return payload;
}
