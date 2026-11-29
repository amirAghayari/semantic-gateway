import http from "k6/http";
import { check } from "k6";

const baseUrl = (__ENV.BASE_URL || "http://localhost:3101").replace(/\/$/, "");
const email = __ENV.AUTH_EMAIL || "";
const password = __ENV.AUTH_PASSWORD || "";
const tenantId = __ENV.TENANT_ID || "";

export const options = {
  scenarios: {
    api_key_lifecycle: {
      executor: "shared-iterations",
      vus: 1,
      iterations: 1,
      maxDuration: "1m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500", "p(99)<1000"],
  },
};

export function setup() {
  if (!email || !password || !tenantId) {
    throw new Error("Set AUTH_EMAIL, AUTH_PASSWORD, and TENANT_ID for API key tests");
  }
}

export default function () {
  const login = http.post(
    `${baseUrl}/api/auth/login`,
    JSON.stringify({ email, password }),
    { headers: { "Content-Type": "application/json" } },
  );
  const loginOk = check(login, {
    "login returns an access token": (r) =>
      r.status === 200 && Boolean(r.json("accessToken")),
  });
  if (!loginOk) return;

  const headers = {
    Authorization: `Bearer ${String(login.json("accessToken"))}`,
    "Content-Type": "application/json",
  };
  const keysUrl = `${baseUrl}/api/tenants/${tenantId}/api-keys`;

  const create = http.post(
    keysUrl,
    JSON.stringify({ name: `k6-${__VU}-${__ITER}` }),
    { headers },
  );
  const createOk = check(create, {
    "API key is created": (r) => r.status === 201,
    "created response includes one-time secret and key id": (r) => {
      try {
        const body = r.json() as {
          key?: unknown;
          apiKey?: { id?: unknown; keyHash?: unknown };
        };
        return Boolean(body.key && body.apiKey?.id) && !body.apiKey?.keyHash;
      } catch {
        return false;
      }
    },
  });
  if (!createOk) return;

  const body = create.json() as { apiKey: { id: string } };
  const list = http.get(keysUrl, { headers });
  check(list, {
    "API key list returns the created key metadata": (r) => {
      if (r.status !== 200) return false;
      try {
        const keys = r.json() as Array<{ id?: unknown; keyHash?: unknown }>;
        return keys.some((key) => key.id === body.apiKey.id && !key.keyHash);
      } catch {
        return false;
      }
    },
  });

  const revoke = http.del(`${keysUrl}/${body.apiKey.id}`, null, { headers });
  check(revoke, {
    "API key is revoked": (r) => r.status === 200,
  });
}
