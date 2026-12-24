import http from 'k6/http';
import { check, sleep } from 'k6';

// Prueba de carga del catálogo (lectura). Uso:
//   k6 run load/catalog.js
// Contra el stack local: BASE_URL=http://localhost:8080 k6 run load/catalog.js

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';

export const options = {
  scenarios: {
    catalogo: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 20 },
        { duration: '30s', target: 20 },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

const SLUGS = ['casa-blend', 'finca-la-esperanza', 'el-roble', 'bruselas', 'chocolate-de-origen', 'dripper-v60'];

export default function () {
  const list = http.get(`${BASE_URL}/api/products?category=cafe`);
  check(list, {
    'lista 200': (r) => r.status === 200,
    'lista trae productos': (r) => {
      try {
        return r.json('products').length > 0;
      } catch {
        return false;
      }
    },
  });

  const search = http.get(`${BASE_URL}/api/products?q=chocolate`);
  check(search, { 'búsqueda 200': (r) => r.status === 200 });

  const slug = SLUGS[Math.floor(Math.random() * SLUGS.length)];
  const detail = http.get(`${BASE_URL}/api/products/${slug}`);
  check(detail, { 'detalle 200': (r) => r.status === 200 });

  const categories = http.get(`${BASE_URL}/api/categories`);
  check(categories, { 'categorías 200': (r) => r.status === 200 });

  sleep(Math.random() * 0.5 + 0.2);
}
