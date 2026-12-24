import { useEffect, useState } from 'preact/hooks';
import { api, type ApiError } from '../lib/client';
import type { Order, OrderStatus, Product } from '../lib/types';
import { ORDER_STATUS_LABELS, adminTransitions, formatCop, formatDate, shortId, statusLabel } from '../lib/ui';

const STATUS_OPTIONS = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

function OrderRow({
  order,
  onUpdated,
  onError,
}: {
  order: Order;
  onUpdated: (order: Order) => void;
  onError: (message: string) => void;
}) {
  const options = adminTransitions(order.status);
  const [next, setNext] = useState<OrderStatus | ''>(options[0] ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNext(adminTransitions(order.status)[0] ?? '');
  }, [order.status]);

  async function save() {
    if (!next) return;
    setSaving(true);
    try {
      const res = await api<{ order: Order }>(`/api/admin/orders/${order.id}/status`, {
        method: 'PATCH',
        body: { status: next },
      });
      onUpdated(res.order);
    } catch (err) {
      onError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr>
      <td>
        <a class="order-link" href={`/pedido/${order.id}`} style="font-weight: 600; color: var(--cereza);">
          #{shortId(order.id)}
        </a>
        <div class="row-note">{order.items.reduce((sum, item) => sum + item.qty, 0)} productos</div>
      </td>
      <td>
        <strong style="display: block; font-size: 0.86rem;">{order.customer.name}</strong>
        <span class="row-note">{order.customer.email}</span>
      </td>
      <td class="row-note">{formatDate(order.createdAt)}</td>
      <td>
        <strong>{formatCop(order.totalCents)}</strong>
      </td>
      <td>
        <span class={`status-badge status-${order.status}`}>{statusLabel(order.status)}</span>
      </td>
      <td>
        {options.length > 0 ? (
          <div class="table-actions">
            <label class="sr-only" for={`status-${order.id}`}>Nuevo estado del pedido #{shortId(order.id)}</label>
            <select
              id={`status-${order.id}`}
              class="select-small"
              value={next}
              onChange={(e) => setNext((e.target as HTMLSelectElement).value as OrderStatus)}
              disabled={saving}
            >
              {options.map((status) => (
                <option value={status}>{statusLabel(status)}</option>
              ))}
            </select>
            <button type="button" class="btn btn-primary btn-small" disabled={saving} onClick={() => void save()}>
              {saving ? 'Guardando…' : 'Actualizar'}
            </button>
          </div>
        ) : (
          <span class="row-note">Sin acciones</span>
        )}
      </td>
    </tr>
  );
}

function ProductRow({
  product,
  onUpdated,
  onError,
}: {
  product: Product;
  onUpdated: (product: Product) => void;
  onError: (message: string) => void;
}) {
  const [stock, setStock] = useState(String(product.stock));
  const [price, setPrice] = useState(String(Math.round(product.priceCents / 100)));
  const [active, setActive] = useState(product.active);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStock(String(product.stock));
    setPrice(String(Math.round(product.priceCents / 100)));
    setActive(product.active);
  }, [product.stock, product.priceCents, product.active]);

  async function save() {
    const stockNumber = Number(stock);
    const priceNumber = Number(price);
    if (!Number.isInteger(stockNumber) || stockNumber < 0) {
      onError('El stock debe ser un número entero mayor o igual a 0.');
      return;
    }
    if (!Number.isFinite(priceNumber) || priceNumber < 0) {
      onError('El precio debe ser un número mayor o igual a 0.');
      return;
    }
    setSaving(true);
    try {
      const res = await api<{ product: Product }>(`/api/admin/products/${encodeURIComponent(product.id)}`, {
        method: 'PATCH',
        body: { stock: stockNumber, priceCents: Math.round(priceNumber * 100), active },
      });
      onUpdated(res.product);
    } catch (err) {
      onError((err as ApiError).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr>
      <td>
        <div class="table-product">
          <img src={product.imageUrl} alt="" width="42" height="42" />
          <div>
            <strong>{product.name}</strong>
            <span>{product.category.name}</span>
          </div>
        </div>
      </td>
      <td>
        <label class="sr-only" for={`stock-${product.id}`}>Stock de {product.name}</label>
        <input
          id={`stock-${product.id}`}
          class="inline-input"
          type="number"
          min="0"
          step="1"
          value={stock}
          disabled={saving}
          onInput={(e) => setStock((e.target as HTMLInputElement).value)}
        />
      </td>
      <td>
        <label class="sr-only" for={`price-${product.id}`}>Precio en pesos de {product.name}</label>
        <input
          id={`price-${product.id}`}
          class="inline-input"
          type="number"
          min="0"
          step="100"
          value={price}
          disabled={saving}
          onInput={(e) => setPrice((e.target as HTMLInputElement).value)}
        />
      </td>
      <td>
        <label class="switch">
          <input
            type="checkbox"
            checked={active}
            disabled={saving}
            onChange={(e) => setActive((e.target as HTMLInputElement).checked)}
          />
          {active ? 'Activo' : 'Inactivo'}
        </label>
      </td>
      <td>
        <button type="button" class="btn btn-primary btn-small" disabled={saving} onClick={() => void save()}>
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
      </td>
    </tr>
  );
}

export default function AdminPanel() {
  const [tab, setTab] = useState<'orders' | 'products'>('orders');
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  async function loadAll() {
    setLoading(true);
    setLoadError('');
    try {
      const [ordersRes, productsRes] = await Promise.all([
        api<{ orders: Order[] }>('/api/admin/orders'),
        api<{ products: Product[] }>('/api/admin/products'),
      ]);
      setOrders(ordersRes.orders);
      setProducts(productsRes.products);
    } catch (err) {
      setLoadError((err as ApiError).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function flash(message: string) {
    setNotice(message);
    setActionError('');
    window.setTimeout(() => setNotice(''), 3500);
  }

  function reportError(message: string) {
    setActionError(message);
    setNotice('');
  }

  const filteredOrders = statusFilter === 'all' ? orders : orders.filter((order) => order.status === statusFilter);
  const paidOrders = orders.filter((order) => ['paid', 'processing', 'shipped', 'delivered'].includes(order.status));
  const shippedOrders = orders.filter((order) => order.status === 'shipped');
  const lowStock = products.filter((product) => product.active && product.stock <= 5);

  return (
    <div>
      <div class="admin-stats">
        <div class="stat-card"><span>Pedidos totales</span><strong>{orders.length}</strong></div>
        <div class="stat-card"><span>Pagados</span><strong>{paidOrders.length}</strong></div>
        <div class="stat-card"><span>En camino</span><strong>{shippedOrders.length}</strong></div>
        <div class="stat-card"><span>Stock bajo o agotado</span><strong>{lowStock.length}</strong></div>
      </div>

      <div class="admin-toolbar">
        <div class="tabs" role="tablist" aria-label="Secciones del backoffice">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'orders'}
            class={`tab${tab === 'orders' ? ' active' : ''}`}
            onClick={() => {
              setTab('orders');
              setActionError('');
            }}
          >
            Pedidos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'products'}
            class={`tab${tab === 'products' ? ' active' : ''}`}
            onClick={() => {
              setTab('products');
              setActionError('');
            }}
          >
            Inventario
          </button>
        </div>
        <button type="button" class="btn btn-secondary btn-small" onClick={() => void loadAll()} disabled={loading}>
          {loading ? 'Actualizando…' : 'Recargar datos'}
        </button>
      </div>

      {notice && <div class="alert alert-success" role="status">{notice}</div>}
      {actionError && <div class="alert alert-error" role="alert">{actionError}</div>}
      {loadError && (
        <div class="alert alert-error" role="alert">
          {loadError}{' '}
          <button type="button" class="btn btn-small btn-secondary" onClick={() => void loadAll()}>
            Reintentar
          </button>
        </div>
      )}

      {loading && orders.length === 0 ? (
        <div class="loading-block">Cargando el backoffice…</div>
      ) : tab === 'orders' ? (
        <>
          <div class="admin-toolbar">
            <div class="field" style="max-width: 260px;">
              <label for="admin-status-filter">Filtrar por estado</label>
              <select
                id="admin-status-filter"
                class="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter((e.target as HTMLSelectElement).value as 'all' | OrderStatus)}
              >
                <option value="all">Todos los estados</option>
                {STATUS_OPTIONS.map((status) => (
                  <option value={status}>{statusLabel(status)}</option>
                ))}
              </select>
            </div>
            <span class="small muted">{filteredOrders.length} pedidos</span>
          </div>

          {filteredOrders.length === 0 ? (
            <div class="empty-state">
              <h2>No hay pedidos para este filtro</h2>
              <p>Prueba con otro estado o espera a que llegue el próximo pedido.</p>
            </div>
          ) : (
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Cliente</th>
                    <th>Fecha</th>
                    <th>Total</th>
                    <th>Estado</th>
                    <th>Cambiar estado</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.map((order) => (
                    <OrderRow
                      key={order.id}
                      order={order}
                      onUpdated={(updated) => {
                        setOrders((list) => list.map((item) => (item.id === updated.id ? updated : item)));
                        flash(`Pedido #${shortId(updated.id)} actualizado a "${statusLabel(updated.status)}".`);
                      }}
                      onError={reportError}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Stock</th>
                <th>Precio (COP)</th>
                <th>Disponibilidad</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  onUpdated={(updated) => {
                    setProducts((list) => list.map((item) => (item.id === updated.id ? updated : item)));
                    flash(`"${updated.name}" actualizado.`);
                  }}
                  onError={reportError}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
