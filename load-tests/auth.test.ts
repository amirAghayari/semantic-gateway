import http from "k6/http";
import { check, sleep, fail } from "k6";

const BASE_URL = (__ENV.BASE_URL || "http://localhost:3101").replace(/\/$/, "");
const ACCESS_TOKEN = __ENV.AUTH_ACCESS_TOKEN || "";

export const options = {
  stages: [
    { duration: "20s", target: 10 },
    { duration: "20s", target: 25 },
    { duration: "1m", target: 50 },
    { duration: "20s", target: 0 },
  ],

  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500", "p(99)<1000"],
    checks: ["rate>0.99"],
  },
};

export function setup() {
  if (!ACCESS_TOKEN) {
    fail("AUTH_ACCESS_TOKEN is missing. Set it before running k6.");
  }

  return {
    token: ACCESS_TOKEN,
  };
}

export default function (data: { token: string }) {
  const response = http.get(`${BASE_URL}/api/auth/me`, {
    headers: {
      Authorization: `Bearer ${data.token}`,
      Accept: "application/json",
    },
    tags: {
      endpoint: "auth_me",
    },
    timeout: "10s",
  });

  const success = check(response, {
    "authenticated endpoint returns 200": (r) => r.status === 200,

    "response contains user id": (r) => {
      try {
        return Boolean(r.json("id"));
      } catch {
        return false;
      }
    },

    "response contains user email": (r) => {
      try {
        return Boolean(r.json("email"));
      } catch {
        return false;
      }
    },
  });

  if (!success && __ITER === 0) {
    console.error(
      `[AUTH ERROR] VU=${__VU} | Status=${response.status} | Body=${String(response.body).slice(0, 300)}`,
    );
  }

  sleep(1);
}
