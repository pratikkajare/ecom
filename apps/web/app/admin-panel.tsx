'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { api, errorText, formatMinor, json, money, orderStatus } from './shop-api';
import type { Category, Order, Product, Refund, Stock } from './interfaces/shop.interface';

export function AdminPanel({ categories }: { categories: Category[] }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [stock, setStock] = useState<Stock | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [refundKey, setRefundKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    void Promise.all([api<{ items: Product[] }>('admin/products'), api<{ items: Order[] }>('admin/orders')])
      .then(([catalog, sales]) => { if (current) { setProducts(catalog.items); setOrders(sales.items); } })
      .catch((error) => { if (current) setFeedback(errorText(error)); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setStock(null);
    void api<Stock>('inventory/' + selected.id, { signal: abort.signal })
      .then(setStock).catch(() => {});
    return () => abort.abort();
  }, [selected]);

  useEffect(() => {
    if (!order) return;
    const abort = new AbortController();
    setRefunds([]);
    setRefundKey('');
    void api<{ items: Refund[] }>(`admin/orders/${order.id}/refunds`, { signal: abort.signal })
      .then(({ items }) => setRefunds(items))
      .catch((error) => { if (!abort.signal.aborted) setFeedback(errorText(error)); });
    return () => abort.abort();
  }, [order]);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setFeedback('');
    try { await operation(); }
    catch (error) { setFeedback(errorText(error)); }
    finally { setBusy(false); }
  }

  function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const path = selected ? 'admin/products/' + selected.id : 'admin/products';
      const saved = await api<Product>(path, json(data, selected ? 'PUT' : 'POST'));
      setProducts((previous) => [...previous.filter((item) => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setSelected(saved);
      setFeedback('Product saved.');
    });
  }

  function saveStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const amount = Number(new FormData(event.currentTarget).get('available'));
    void run(async () => {
      setStock(await api<Stock>('admin/inventory/' + selected.id, json({ availableQuantity: amount }, 'PUT')));
      setFeedback('Stock updated.');
    });
  }

  function submitRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!order) return;
    const input = String(new FormData(event.currentTarget).get('amount'));
    const [whole, cents = ''] = input.split('.');
    if (!/^\d{1,17}(\.\d{1,2})?$/.test(input)) { setFeedback('Enter an amount with up to two decimal places.'); return; }
    const amount = (BigInt(whole) * 100n + BigInt(cents.padEnd(2, '0'))).toString();
    const key = refundKey || crypto.randomUUID();
    setRefundKey(key);
    void run(async () => {
      const refund = await api<Refund>(`admin/orders/${order.id}/refunds`, json({ amountMinor: amount }, 'POST', key));
      setRefunds((previous) => [...previous.filter((item) => item.id !== refund.id), refund]);
      setRefundKey('');
      setFeedback('Refund recorded.');
    });
  }

  return <>
    <h1>Shop administration</h1>
    {feedback && <p className="feedback" role="status">{feedback}</p>}
    <div className="admin-grid">
      <section className="summary">
        <h2>Products and inventory</h2>
        <label>Product<select disabled={busy} value={selected?.id ?? ''} onChange={(event) => setSelected(products.find(({ id }) => id === event.target.value) ?? null)}>
          <option value="">New product</option>{products.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.sku}</option>)}
        </select></label>
        <form key={selected?.id ?? 'new'} onSubmit={saveProduct}>
          <label>Name<input name="name" required defaultValue={selected?.name} maxLength={140} /></label>
          <label>SKU<input name="sku" required defaultValue={selected?.sku} maxLength={64} /></label>
          <label>Description<textarea name="description" defaultValue={selected?.description} maxLength={2000} rows={3} /></label>
          <label>Category<select required name="categoryId" defaultValue={selected?.categoryId ?? ''}>
            <option value="">Select a category</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <div className="actions"><label>Price<input name="price" required inputMode="decimal" defaultValue={selected?.price} /></label>
            <label>Currency<input name="currency" required pattern="[A-Z]{3}" defaultValue={selected?.currency ?? 'INR'} /></label></div>
          <label>Status<select name="status" defaultValue={selected?.status ?? 'DRAFT'}>
            <option value="DRAFT">Draft</option><option value="ACTIVE">Active</option><option value="ARCHIVED">Archived</option>
          </select></label>
          <button className="button" disabled={busy}>Save product</button>
        </form>
        {selected && <form className="separate" key={selected.id + String(stock?.availableQuantity)} onSubmit={saveStock}>
          <label>Available stock<input type="number" min={0} max={2147483647} name="available" required defaultValue={stock?.availableQuantity ?? 0} /></label>
          {stock && <p>{stock.reservedQuantity} reserved</p>}
          <button className="button outline" disabled={busy}>Update stock</button>
        </form>}
      </section>
      <section className="summary">
        <h2>Orders and refunds</h2>
        <label>Order<select disabled={busy} value={order?.id ?? ''} onChange={(event) => setOrder(orders.find(({ id }) => id === event.target.value) ?? null)}>
          <option value="">Select an order</option>{orders.map((item) => <option key={item.id} value={item.id}>Order {item.id.slice(0, 8)} · {orderStatus(item.status)}</option>)}
        </select></label>
        {!orders.length && <p>No orders yet.</p>}
        {order && <>
          <p className="subtotal"><span>{orderStatus(order.status)}</span><strong>{money(order.total, order.currency)}</strong></p>
          {refunds.length > 0 && <ul>{refunds.map((item) => <li key={item.id}>{formatMinor(item.amountMinor, order.currency)} refunded on {new Date(item.createdAt).toLocaleDateString()}</li>)}</ul>}
          {order.status === 'CONFIRMED' && <form onSubmit={submitRefund}>
            <label>Refund amount ({order.currency})<input inputMode="decimal" name="amount" required onChange={() => setRefundKey('')} /></label>
            <button className="button outline" disabled={busy}>Issue mock refund</button>
          </form>}
        </>}
      </section>
    </div>
  </>;
}
