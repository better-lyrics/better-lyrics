import {
  BROWSE_URL,
  NEXT_URL,
  parseQueue,
  parseShelf,
  queueTab,
  QUEUE_URL,
  REQUEST_REPLAY_EVENT,
  RESPONSE_EVENT,
} from "@modules/lyrics/requestSniffer/utils";

/**
 * Keep the page's localized titles for display. Only the request for canonical
 * artist and album names changes locale, using the same credentials as the page.
 */
async function englishQueue(fetch, url, request, headers) {
  request.context.client.hl = "en";
  const englishHeaders = new Headers(headers);
  englishHeaders.delete("content-encoding");
  englishHeaders.delete("content-length");
  const response = await fetch(url.replace(/([?&]hl=)[^&]+/i, "$1en"), {
    method: "POST",
    headers: englishHeaders,
    body: JSON.stringify(request),
    credentials: "include",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`Queue request failed (${response.status})`);
  const data = await response.json();
  if (!data || data.error) throw new Error("Invalid English queue");
  return data;
}

async function readRequest(request) {
  if (request.method !== "POST" || !request.body) return {};
  const encoding = request.headers.get("content-encoding")?.toLowerCase();
  if ((encoding === "gzip" || encoding === "deflate") && typeof DecompressionStream !== "undefined") {
    return new Response(request.body.pipeThrough(new DecompressionStream(encoding))).json();
  }
  return request.json();
}

async function readResponse(response, browse) {
  try {
    if (!browse) return (await response.json()) ?? {};
    const body = await response.text();
    // Most /browse payloads are home or artist pages. A shelf key may use a JSON escape.
    if (!body.includes("musicDescriptionShelfRenderer") && !/\\u00[4-7]/.test(body)) return {};
    return JSON.parse(body) ?? {};
  } catch (error) {
    console.error("Better Lyrics: Error reading response JSON:", error);
    return {};
  }
}

function emit(detail) {
  if (detail) document.dispatchEvent(new CustomEvent(RESPONSE_EVENT, { detail }));
}

/** Extension.js cleans up the interceptor before reinjecting an updated build. */
export default function initializeRequestInterceptor() {
  const key = Symbol.for("better-lyrics.request-sniffer-replay-cache");
  const previous = window[key];
  const cache =
    previous?.version === 2 && previous.browseResponses instanceof Map
      ? previous
      : { version: 2, sequence: 0, pending: 0, browseResponses: new Map() };
  window[key] = cache;

  // A continuation, tab refresh or song change can replace just part of /next.
  // These slots normally reference the same projection, never the raw responses.
  function rememberQueue(detail) {
    const { videoId, videos, browseId } = detail.queue;
    const newer = prior => !prior || prior.sequence <= detail.sequence;
    if (videoId && newer(cache.current)) {
      if (videoId !== cache.current?.queue.videoId) cache.tab = undefined;
      cache.current = detail;
    }
    if (browseId !== undefined && videoId === cache.current?.queue.videoId && newer(cache.tab)) cache.tab = detail;
    if (videos.length) {
      if (newer(cache.page)) cache.page = detail;
      if (videoId && newer(cache.playlist) && (browseId !== undefined || videos.some(song => song.id === videoId))) {
        cache.playlist = detail;
      }
    }
  }

  function rememberBrowse(detail) {
    const { browseId } = detail;
    if (!cache.pending && cache.tab && browseId !== cache.tab.queue.browseId) return;
    const responses = cache.browseResponses;
    responses.delete(browseId);
    responses.set(browseId, detail);
    if (responses.size > 32) responses.delete(responses.keys().next().value);
  }

  // An interceptor from before this update may still hold the startup responses.
  if (previous?.version === 1 && previous.browseResponses instanceof Map) {
    const last = previous.lastNextResponse;
    if (last?.responseJson) {
      const queue = parseQueue(last.requestJson?.videoId, last.responseJson, last.localizedResponseJson);
      rememberQueue({ url: NEXT_URL, sequence: 0, queue });
    }
    for (const [browseId, detail] of previous.browseResponses) {
      rememberBrowse({ url: BROWSE_URL, browseId, shelf: parseShelf(detail.responseJson ?? {}) });
    }
  }

  function replay(event) {
    if (cache.interceptor !== interceptedFetch) return;
    event?.preventDefault();
    // Establish the tab and counterpart associations before replaying their lyrics.
    const records = new Set([cache.playlist, cache.tab, cache.page, cache.current]);
    for (const detail of [...records].filter(Boolean).sort((a, b) => a.sequence - b.sequence)) emit(detail);
    if (cache.tab) emit(cache.browseResponses.get(cache.tab.queue.browseId));
    else if (!cache.pending) {
      for (const detail of cache.browseResponses.values()) emit(detail);
    }
  }

  async function inspect(response, url, body, headers, sequence) {
    const request = await body;
    const browse = url.startsWith(BROWSE_URL);
    const browseId = request?.browseId;
    if (browse && (typeof browseId !== "string" || !browseId)) return response.body?.cancel();
    const local = await readResponse(response, browse);
    if (browse) {
      const detail = { url: BROWSE_URL, browseId, shelf: parseShelf(local) };
      rememberBrowse(detail);
      emit(cache.pending ? { ...detail, awaitingQueue: true } : detail);
      return;
    }

    const next = url.startsWith(NEXT_URL);
    const locale = request?.context?.client?.hl;
    let english;
    if (locale && locale !== "en") {
      const tab = next && queueTab(request.videoId, local);
      if (tab) {
        const detail = { url: NEXT_URL, sequence, queue: tab };
        rememberQueue(detail);
        emit(detail);
        if (tab.browseId) emit(cache.browseResponses.get(tab.browseId));
      }
      try {
        english = await englishQueue(originalFetch, url, request, headers);
      } catch (error) {
        console.error("Better Lyrics: English queue fetch failed, using localized response:", error);
      }
    }
    const queue = parseQueue(next ? request?.videoId : undefined, english ?? local, english ? local : undefined);
    const detail = { url: next ? NEXT_URL : QUEUE_URL, sequence, queue };
    if (next) rememberQueue(detail);
    emit(detail);
    // The native lyrics request can complete while an English retry is in flight.
    if (queue.browseId) emit(cache.browseResponses.get(queue.browseId));
  }

  function finishQueue() {
    if (--cache.pending) return;
    for (const [browseId, detail] of cache.browseResponses) {
      if (!cache.tab) emit(detail);
      else if (browseId !== cache.tab.queue.browseId) cache.browseResponses.delete(browseId);
    }
  }

  const originalFetch = window.fetch === cache.interceptor ? cache.originalFetch : window.fetch;
  function interceptedFetch(input, init) {
    const href = typeof input === "string" ? input : (input?.url ?? input?.href);
    const url = href?.startsWith("/youtubei/") ? window.location.origin + href : href;
    const next = url?.startsWith(NEXT_URL);
    const browse = url?.startsWith(BROWSE_URL);
    if (!cache.interceptor || (!next && !browse && !url?.startsWith(QUEUE_URL))) return originalFetch(input, init);

    let copy;
    try {
      // Clone the effective request once, including init overrides or a stream body.
      if ((init && input instanceof Request) || init?.body instanceof ReadableStream) {
        input = new Request(input instanceof Request ? input : url, init);
        init = undefined;
      }
      copy = input instanceof Request ? input.clone() : new Request(url, init);
    } catch (error) {
      console.error("Better Lyrics: Error copying request:", error);
      return originalFetch(input, init);
    }

    // Network and localization retries can finish out of request order.
    const sequence = ++cache.sequence;
    const fetched = originalFetch(input, init);
    const body = readRequest(copy).catch(error => {
      console.error("Better Lyrics: Error reading request JSON:", error);
      return {};
    });
    // Browse continuations have no lyrics id. Usually the body is decoded before
    // the response arrives, so these requests need no second response reader.
    let needed = true;
    if (browse) {
      void body.then(request => {
        needed = Boolean(request?.browseId);
      });
    }
    if (next) cache.pending++;

    const inspected = fetched
      .then(response => {
        if (!needed || cache.seen?.has(response)) return;
        cache.seen?.add(response);
        const target = response.url || url;
        if (!target.startsWith(NEXT_URL) && !target.startsWith(BROWSE_URL) && !target.startsWith(QUEUE_URL)) return;
        return inspect(response.clone(), target, body, copy.headers, sequence);
      })
      .catch(error => {
        if (error?.name !== "AbortError") console.error("Better Lyrics: Error inspecting response:", error);
      });
    if (next) void inspected.then(finishQueue);
    return fetched;
  }

  // A page can retain a bound fetch from an earlier generation. Inspect any
  // one response only once, and leave retained hooks passive after cleanup.
  if (previous) cache.seen ??= new WeakSet();
  cache.interceptor = interceptedFetch;
  cache.originalFetch = originalFetch;
  window.fetch = interceptedFetch;
  document.addEventListener(REQUEST_REPLAY_EVENT, replay);
  if (previous) replay();

  return () => {
    if (window.fetch === interceptedFetch) window.fetch = originalFetch;
    if (cache.interceptor === interceptedFetch) cache.interceptor = undefined;
    document.removeEventListener(REQUEST_REPLAY_EVENT, replay);
  };
}
