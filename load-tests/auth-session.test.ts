import http from "k6/http";
import { check } from "k6";

const baseUrl = (__ENV.BASE_URL || "http://localhost:3101").replace(/\/$/, "");
const email = __ENV.AUTH_EMAIL || "";
const password = __ENV.AUTH_PASSWORD || "";

export const options = {
  // Keep this below the login limit of 10 attempts per client IP per 15 minutes.
  scenarios: {
    session_lifecycle: {
      executor: "shared-iterations",
      vus: 5,
      iterations: 5,
      maxDuration: "1m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500", "p(99)<1000"],
  },
};

export function setup() {
  if (!email || !password) {
    throw new Error("Set AUTH_EMAIL and AUTH_PASSWORD to a verified test account");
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

  const accessToken = String(login.json("accessToken"));
  const me = http.get(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const meOk = check(me, {
    "me returns the authenticated user": (r) => {
      if (r.status !== 200) return false;
      const body = r.json() as { id?: unknown; email?: unknown };
      return Boolean(body.id && body.email);
    },
  });
  if (!meOk) return;

  // k6's per-VU cookie jar sends the refresh cookie set by login and updates it
  // with the rotated cookie returned by refresh.
  const refresh = http.post(`${baseUrl}/api/auth/refresh`);
  const refreshOk = check(refresh, {
    "refresh rotates the session": (r) =>
      r.status === 200 && Boolean(r.json("accessToken")),
  });
  if (!refreshOk) return;

  const logout = http.post(`${baseUrl}/api/auth/logout`);
  check(logout, {
    "logout revokes the session": (r) => r.status === 200,
  });
}
