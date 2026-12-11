// DataForSEO-Client (v3). Zugang nur aus der Umgebung: DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD (lokal .env.local, CI: GitHub Secrets).
// Wiederholung nur bei Netzwerkfehlern, HTTP 5xx/429 oder DataForSEO-Ratenlimit/Serverfehler – mit Backoff, höchstens maxRetries.
// Zeitüberschreitungen werden NICHT wiederholt: der Aufruf kann bereits abgerechnet sein (keine Doppelabrechnung).
const BASE = "https://api.dataforseo.com/v3/";

/** DataForSEO-Statuscodes, bei denen ein erneuter Versuch sinnvoll ist (Ratenlimit, gleichzeitige Anfragen, Serverfehler) */
export const retryableStatus = (code) => code === 40202 || code === 40209 || (code >= 50000 && code < 60000);

export class ApiError extends Error {
  constructor(message, { retryable = false, timeout = false, statusCode = null } = {}) {
    super(message);
    this.retryable = retryable;
    this.timeout = timeout;
    this.statusCode = statusCode;
  }
}

export function hasCredentials(env = process.env) {
  return Boolean(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD);
}

export function createClient({ env = process.env, timeoutMs = 150000, maxRetries = 2, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!hasCredentials(env)) throw new Error("DataForSEO-Zugang fehlt (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD).");
  const auth = "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");

  async function once(method, path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(BASE + path, {
        method,
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (err) {
      if (ctrl.signal.aborted) throw new ApiError(`Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)} s`, { timeout: true });
      throw new ApiError(`Netzwerkfehler: ${err?.code ?? err?.name ?? "unbekannt"}`, { retryable: true });
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429 || res.status >= 500) throw new ApiError(`HTTP ${res.status}`, { retryable: true, statusCode: res.status });
    if (res.status === 401 || res.status === 403) throw new ApiError(`HTTP ${res.status}: Zugang abgelehnt`, { statusCode: res.status });
    let json;
    try {
      json = await res.json();
    } catch {
      throw new ApiError(`HTTP ${res.status}: keine JSON-Antwort`, { retryable: res.status >= 500, statusCode: res.status });
    }
    if (json?.status_code !== 20000) {
      throw new ApiError(`DataForSEO ${json?.status_code}: ${json?.status_message ?? ""}`, { retryable: retryableStatus(json?.status_code), statusCode: json?.status_code });
    }
    const task = json.tasks?.[0];
    if (task && task.status_code !== 20000 && retryableStatus(task.status_code)) {
      throw new ApiError(`DataForSEO-Task ${task.status_code}: ${task.status_message ?? ""}`, { retryable: true, statusCode: task.status_code });
    }
    return json;
  }

  async function call(method, path, body) {
    let attempt = 0;
    for (;;) {
      attempt++;
      try {
        return { json: await once(method, path, body), attempts: attempt };
      } catch (err) {
        if (!(err instanceof ApiError) || !err.retryable || attempt > maxRetries) {
          if (err instanceof ApiError) err.attempts = attempt;
          throw err;
        }
        await sleep(2000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 500));
      }
    }
  }

  return {
    post: (path, body) => call("POST", path, body),
    get: (path) => call("GET", path),
  };
}

/** Anfrage für llm_responses/live aus den Einstellungen (force_web_search nur, wenn das Modell es kann) */
export function llmRequest(settings, market, { tag, supportsForce = true } = {}) {
  const req = {
    user_prompt: market.prompt,
    model_name: settings.model_name,
    system_message: settings.system_message,
    max_output_tokens: settings.max_output_tokens,
    web_search: settings.web_search,
    web_search_country_iso_code: settings.web_search_country_iso_code,
    tag,
  };
  if (settings.web_search && settings.force_web_search && supportsForce) req.force_web_search = true;
  return [req];
}

export const LLM_PATH = "ai_optimization/chat_gpt/llm_responses/live";
export const MODELS_PATH = "ai_optimization/chat_gpt/llm_responses/models";
