import http from "k6/http";
import { check, sleep } from "k6";

const baseUrl = (__ENV.BASE_URL || "http://localhost:3101").replace(/\/$/, "");
const accessToken = __ENV.AUTH_ACCESS_TOKEN || "";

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
  },
};

export default function () {
  const response = http.get(`${baseUrl}/api/auth/me`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  check(response, {
    "authenticated user endpoint returns 200": (r) => r.status === 200,
    "response contains the user": (r) => {
      try {
        const body = r.json() as { id?: unknown; email?: unknown };
        return Boolean(body.id && body.email);
      } catch {
        return false;
      }
    },
  });

  sleep(1);
}
