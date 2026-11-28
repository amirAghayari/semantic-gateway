import http from "k6/http";
import { check, sleep } from "k6";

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
  const response = http.get("http://localhost:3101/api/health");

  check(response, {
    "status is 200": (r) => r.status === 200,
  });

  sleep(1);
}
