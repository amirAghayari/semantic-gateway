import http from "k6/http";
import { check, sleep, fail } from "k6";

const baseUrl = (__ENV.BASE_URL || "http://localhost:3101").replace(/\/$/, "");
const apiKey = __ENV.GATEWAY_API_KEY || "";
const mode = (__ENV.MODE || "hot-cache").toLowerCase();
const prompt = __ENV.GATEWAY_PROMPT || "Explain what a semantic cache does in one sentence.";
const vus = Number(__ENV.VUS || 1);
const duration = __ENV.DURATION || "1m";
const pauseSeconds = Number(__ENV.PAUSE_SECONDS || 1.2);

export const options = {
  scenarios: {
    gateway: {
      executor: "constant-vus",
      vus,
      duration,
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<5000", "p(99)<15000"],
    checks: ["rate>0.99"],
  },
};

function query(text) {
  return http.post(
    `${baseUrl}/api/gateway/query`,
    JSON.stringify({ prompt: text }),
    {
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
      tags: { endpoint: "gateway_query", mode },
      timeout: "90s",
    },
  );
}

export function setup() {
  if (!apiKey) fail("GATEWAY_API_KEY is required.");
  if (!Number.isSafeInteger(vus) || vus < 1) fail("VUS must be a positive integer.");
  if (!Number.isFinite(pauseSeconds) || pauseSeconds < 0) {
    fail("PAUSE_SECONDS must be zero or greater.");
  }
  if (mode !== "hot-cache" && mode !== "provider-miss") {
    fail("MODE must be hot-cache or provider-miss.");
  }

  if (mode === "hot-cache") {
    const warmup = query(prompt);
    const ok = check(warmup, {
      "cache warmup succeeds": (r) => r.status === 200 && Boolean(r.json("data.response")),
    });
    if (!ok) fail(`Cache warmup failed with HTTP ${warmup.status}. Check API key and provider configuration.`);
  }
  return { runId: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
}

export default function (data) {
  // A unique prompt bypasses the response cache and exercises embedding,
  // PostgreSQL similarity lookup, and completion-provider work.
  const requestPrompt = mode === "hot-cache"
    ? prompt
    : `${prompt} [load-${data.runId}-${__VU}-${__ITER}]`;
  const response = query(requestPrompt);
  const ok = check(response, {
    "gateway returns HTTP 200": (r) => r.status === 200,
    "gateway response has generated text": (r) => {
      try {
        return Boolean(r.json("data.response"));
      } catch {
        return false;
      }
    },
    ...(mode === "hot-cache"
      ? { "warm prompt is served from hot cache": (r) => r.json("data.cacheType") === "hot" }
      : { "unique prompt reaches provider": (r) => r.json("data.source") === "llm" }),
  });

  if (!ok && __ITER === 0) {
    console.error(`[GATEWAY ERROR] VU=${__VU} status=${response.status} body=${String(response.body).slice(0, 300)}`);
  }
  sleep(pauseSeconds);
}
