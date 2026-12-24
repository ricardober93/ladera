import http from "k6/http";
import { check } from "k6";

// Prueba de escalado horizontal del servicio de catálogo (sin gateway de por medio).
// Uso (desde la red de Compose):
//   docker run --rm -i --network ladera_default -e BASE_URL=http://catalog:3002 grafana/k6 run - < load/catalog-scale.js
// Comparar con 1 réplica y con: docker compose up -d --scale catalog=3 catalog
// Variables opcionales: RATE (iteraciones/s, default 400), DURATION (default 15s)

const BASE_URL = __ENV.BASE_URL || "http://catalog:3002";
const RATE = Number(__ENV.RATE || 400);

export const options = {
  scenarios: {
    catalogo: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1s",
      duration: __ENV.DURATION || "15s",
      preAllocatedVUs: Math.max(40, Math.ceil(RATE / 10)),
      maxVUs: Math.max(120, RATE),
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
  },
};

export default function () {
  const list = http.get(`${BASE_URL}/api/products?category=cafe`);
  check(list, { "lista 200": (r) => r.status === 200 });

  const detail = http.get(`${BASE_URL}/api/products/casa-blend`);
  check(detail, { "detalle 200": (r) => r.status === 200 });
}
