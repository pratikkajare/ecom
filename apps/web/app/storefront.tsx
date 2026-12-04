'use client';

import Image from 'next/image';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AdminPanel } from './admin-panel';
import { api, errorText, formatMinor, json, minorUnits, money, orderStatus, ShopError } from './shop-api';
import type { Category, Customer, Notice, Order, Product, Stock } from './interfaces/shop.interface';

type CartItem = { product: Product; quantity: number };
type Page = 'shop' | 'cart' | 'orders' | 'account' | 'admin';
const photos = new Set(['BAG-001', 'DESK-001', 'DESK-002']);

function ProductPhoto({ product, sizes }: { product: Product; sizes: string }) {
  return <div className="product-photo">
    {photos.has(product.sku) ? <Image fill sizes={sizes} src={`/products/${product.sku}.jpg`} alt={product.name} unoptimized />
      : <span>{product.name}</span>}
  </div>;
}

export function Storefront() {
  const [page, setPage] = useState<Page>('shop');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartReady, setCartReady] = useState(false);
  const [user, setUser] = useState<Customer | null>(null);
  const [activeOrder, setActiveOrder] = useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [detail, setDetail] = useState<Product | null>(null);
  const [stock, setStock] = useState<Stock | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [register, setRegister] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('form-field-cart') ?? '[]');
      if (Array.isArray(saved)) setCart(saved.filter((entry: CartItem) =>
        typeof entry?.product?.id === 'string' && typeof entry.product.name === 'string' &&
        typeof entry.product.price === 'string' && /^\d+(?:\.\d{1,2})?$/.test(entry.product.price) &&
        typeof entry.product.currency === 'string' && /^[A-Z]{3}$/.test(entry.product.currency) &&
        Number.isInteger(entry.quantity) && entry.quantity > 0 && entry.quantity <= 99));
    } catch { /* A new cart replaces an invalid saved cart. */ }
    setCartReady(true);
    void api<Customer>('auth/session').then(setUser).catch(() => {});
    void api<{ items: Category[] }>('categories').then((data) => setCategories(data.items)).catch(() => {});
  }, []);

  useEffect(() => {
    if (cartReady) localStorage.setItem('form-field-cart', JSON.stringify(cart));
  }, [cart, cartReady]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ limit: '12', offset: String(offset) });
    if (category) params.set('categoryId', category);
    if (query) params.set('q', query);
    setLoading(true);
    setCatalogError('');
    void api<{ items: Product[]; hasMore: boolean }>('products?' + params, { signal: controller.signal })
      .then((data) => { setProducts(data.items); setHasMore(data.hasMore); })
      .catch((error) => { if (!controller.signal.aborted) setCatalogError(errorText(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [category, query, offset, refresh]);

  useEffect(() => {
    if (page !== 'orders' || !user) return;
    let active = true;
    const load = () => {
      void api<{ items: Order[] }>('orders').then(({ items }) => {
        if (!active) return;
        setOrders(items);
        setActiveOrder((current) => items.find(({ id }) => id === current?.id) ?? current);
      }).catch((error) => { if (active) setFeedback(errorText(error)); });
      void api<{ items: Notice[] }>('notifications').then(({ items }) => { if (active) setNotices(items); }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 6000);
    return () => { active = false; clearInterval(timer); };
  }, [page, user]);

  useEffect(() => {
    if (!detail) return;
    const controller = new AbortController();
    dialog.current?.showModal();
    setStock(null);
    void api<Stock>('inventory/' + detail.id, { signal: controller.signal }).then(setStock).catch(() => {});
    return () => controller.abort();
  }, [detail]);

  function go(to: Page) {
    setFeedback('');
    setPage(to);
    window.scrollTo({ top: 0 });
  }

  function setQuantity(product: Product, quantity: number) {
    localStorage.removeItem('form-field-checkout');
    setCart((previous) => {
      const exists = previous.some((item) => item.product.id === product.id);
      if (!exists) return quantity > 0 ? [...previous, { product, quantity }] : previous;
      return previous.flatMap((item) => item.product.id !== product.id ? [item] : quantity > 0 ? [{ product, quantity }] : []);
    });
  }

  function add(product: Product) {
    const quantity = (cart.find((item) => item.product.id === product.id)?.quantity ?? 0) + 1;
    if (quantity <= 99) setQuantity(product, quantity);
    setFeedback(quantity <= 99 ? `${product.name} added to your bag.` : 'Your bag already has the maximum quantity.');
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFeedback('');
    try {
      const data = Object.fromEntries(new FormData(event.currentTarget));
      const account = await api<Customer>(register ? 'auth/register' : 'auth/login', json(data));
      setUser(account);
      go(cart.length ? 'cart' : 'shop');
    } catch (error) { setFeedback(errorText(error)); }
    finally { setBusy(false); }
  }

  async function logout() {
    setBusy(true);
    try {
      await api('auth/logout', json({}));
      setUser(null);
      setOrders([]);
      setNotices([]);
      setActiveOrder(null);
      localStorage.removeItem('form-field-checkout');
      go('shop');
    } catch (error) { setFeedback(errorText(error)); }
    finally { setBusy(false); }
  }

  async function checkout() {
    if (!user) { go('account'); setFeedback('Sign in to place your order.'); return; }
    setBusy(true);
    setFeedback('');
    try {
      const key = localStorage.getItem('form-field-checkout') ?? window.crypto.randomUUID();
      localStorage.setItem('form-field-checkout', key);
      const order = await api<Order>('orders', json({ items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })) }, 'POST', key));
      setActiveOrder(order);
      setCart([]);
      localStorage.removeItem('form-field-checkout');
      go('orders');
    } catch (error) {
      if (error instanceof ShopError && error.status === 409) localStorage.removeItem('form-field-checkout');
      setFeedback(errorText(error));
    }
    finally { setBusy(false); }
  }

  async function pay(order: Order, outcome: 'SUCCESS' | 'FAILURE') {
    setBusy(true);
    setFeedback('');
    try {
      const updated = await api<Order>(`orders/${order.id}/payment`, json({ outcome }));
      setActiveOrder(updated);
      setOrders((items) => items.map((item) => item.id === updated.id ? updated : item));
    } catch (error) { setFeedback(errorText(error)); }
    finally { setBusy(false); }
  }

  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = cart.reduce((sum, item) => sum + minorUnits(item.product.price) * BigInt(item.quantity), 0n);
  const currency = cart[0]?.product.currency ?? 'INR';
  const mixedCurrency = cart.some((item) => item.product.currency !== currency);

  return <>
    <header className="masthead">
      <button className="wordmark" onClick={() => go('shop')}>Form <i>&</i> Field</button>
      <nav aria-label="Main navigation">
        <button className={page === 'shop' ? 'current' : ''} onClick={() => go('shop')}>Shop</button>
        <button className={page === 'orders' ? 'current' : ''} onClick={() => go('orders')}>Orders</button>
        {user?.role === 'admin' && <button className={page === 'admin' ? 'current' : ''} onClick={() => go('admin')}>Admin</button>}
        <button className={page === 'account' ? 'current' : ''} onClick={() => go('account')}>{user ? 'Account' : 'Sign in'}</button>
        <button className="bag-link" onClick={() => go('cart')}>Bag <span>{totalItems}</span></button>
      </nav>
    </header>
    <main>
      {page === 'shop' && <>
        <section className="hero">
          <div className="hero-copy"><p className="eyebrow">The everyday collection</p><h1>Good forms<br />for daily life.</h1>
            <p>Considered essentials for where you work and wherever the day takes you.</p>
            <a className="button light" href="#collection">Explore the collection</a>
          </div>
          <div className="hero-photo"><Image fill priority unoptimized sizes="(max-width: 720px) 100vw, 56vw" src="/products/hero.jpg" alt="A canvas tote, felt desk mat, and hardcover notebook in afternoon light" /></div>
        </section>
        <section className="collection" id="collection">
          <div className="section-heading"><h2>Shop essentials</h2><form className="search" onSubmit={(event) => {
            event.preventDefault(); setOffset(0); setQuery(search.trim());
          }}><input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search products" placeholder="Search products" maxLength={100} /><button>Search</button></form></div>
          <div className="filters" aria-label="Filter by category">
            <button className={!category ? 'selected' : ''} onClick={() => { setCategory(''); setOffset(0); }}>All goods</button>
            {categories.map((item) => <button key={item.id} className={category === item.id ? 'selected' : ''} onClick={() => { setCategory(item.id); setOffset(0); }}>{item.name}</button>)}
          </div>
          {feedback && <p className="feedback" role="status">{feedback}</p>}
          {loading ? <p className="empty" role="status">Loading the collection…</p> : catalogError ? <div className="empty" role="alert">{catalogError} <button className="button outline" onClick={() => setRefresh((value) => value + 1)}>Retry</button></div>
            : products.length === 0 ? <p className="empty">No products match your search.</p>
              : <div className="product-grid">{products.map((product) => <article className="product" key={product.id}>
                <button className="photo-button" onClick={() => setDetail(product)} aria-label={`View ${product.name}`}><ProductPhoto product={product} sizes="(max-width: 680px) 100vw, 32vw" /></button>
                <div className="product-info"><div><p className="eyebrow">{product.categoryName}</p><h3><button onClick={() => setDetail(product)}>{product.name}</button></h3></div><p>{money(product.price, product.currency)}</p></div>
                <button className="button outline add" onClick={() => add(product)}>Add to bag</button>
              </article>)}</div>}
          {(offset > 0 || hasMore) && <div className="actions"><button className="button outline" disabled={offset === 0} onClick={() => setOffset(offset - 12)}>Previous</button><button className="button outline" disabled={!hasMore} onClick={() => setOffset(offset + 12)}>Next</button></div>}
        </section>
      </>}
      {page !== 'shop' && <section className="workspace">
        {feedback && <p className="feedback" role="status">{feedback}</p>}
        {page === 'cart' && <>
          <h1>Your bag</h1>
          {!cart.length ? <div className="empty">Your bag is empty. <button className="button" onClick={() => go('shop')}>Browse goods</button></div> :
            <div className="cart-layout"><div className="rows">{cart.map(({ product, quantity }) => <div className="cart-row" key={product.id}>
              <ProductPhoto product={product} sizes="76px" /><div><h3>{product.name}</h3><p>{money(product.price, product.currency)}</p></div>
              <div className="counter"><button aria-label={`Remove one ${product.name}`} disabled={busy} onClick={() => setQuantity(product, quantity - 1)}>−</button><span>{quantity}</span><button aria-label={`Add one ${product.name}`} disabled={quantity >= 99 || busy} onClick={() => setQuantity(product, quantity + 1)}>+</button></div>
            </div>)}</div><aside className="summary"><h2>Order summary</h2>
              {mixedCurrency ? <p>Place separate orders for items in different currencies.</p> : <p className="subtotal">Subtotal <strong>{formatMinor(subtotal, currency)}</strong></p>}
              <p>Stock and prices are confirmed at checkout.</p><button className="button" disabled={busy || mixedCurrency || cart.length > 20} onClick={checkout}>{busy ? 'Reserving stock…' : 'Continue to checkout'}</button>
              {cart.length > 20 && <p>Checkout supports up to 20 different products.</p>}</aside></div>}
        </>}
        {page === 'account' && <div className="form-card"><h1>{user ? 'Your account' : register ? 'Create an account' : 'Sign in'}</h1>
          {user ? <><p>{user.name}</p><p>{user.email}</p><button className="button outline" disabled={busy} onClick={logout}>Sign out</button></>
            : <form onSubmit={signIn}>{register && <label>Name<input required name="name" maxLength={100} autoComplete="name" /></label>}
              <label>Email<input required type="email" name="email" maxLength={254} autoComplete="email" /></label>
              <label>Password<input required type="password" name="password" minLength={10} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
              <button className="button" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
              <button type="button" className="text-button" disabled={busy} onClick={() => { setRegister(!register); setFeedback(''); }}>{register ? 'Use an existing account' : 'Create an account'}</button>
            </form>}
        </div>}
        {page === 'orders' && <>
          <h1>Your orders</h1>
          {!user ? <div className="empty">Sign in to see your orders. <button className="button" onClick={() => go('account')}>Sign in</button></div> : <>
            {activeOrder && <article className="summary order-detail"><p className="eyebrow">Order {activeOrder.id.slice(0, 8)}</p><h2>{orderStatus(activeOrder.status)}</h2>
              <div className="rows">{activeOrder.items.map((item) => <p className="subtotal" key={item.productId}><span>{item.quantity} × {item.name}</span><span>{money(item.unitPrice, activeOrder.currency)} each</span></p>)}</div>
              <p className="subtotal"><strong>Total</strong><strong>{money(activeOrder.total, activeOrder.currency)}</strong></p>
              {activeOrder.status === 'PENDING_PAYMENT' && <><p>Demo payment · {activeOrder.expiresAt && `available until ${new Date(activeOrder.expiresAt).toLocaleTimeString()}`}</p>
                <div className="actions"><button className="button" disabled={busy} onClick={() => pay(activeOrder, 'SUCCESS')}>Simulate payment</button><button className="button outline" disabled={busy} onClick={() => pay(activeOrder, 'FAILURE')}>Simulate decline</button></div>
              </>}
            </article>}
            {!orders.length && !activeOrder ? <p className="empty">No orders yet.</p> : <div className="rows order-list">
              {orders.map((item) => <button key={item.id} className="order-row" onClick={() => setActiveOrder(item)}>
                <span><strong>Order {item.id.slice(0, 8)}</strong><small>{new Date(item.createdAt).toLocaleDateString()}</small></span>
                <span>{orderStatus(item.status)}</span><strong>{money(item.total, item.currency)}</strong>
              </button>)}
            </div>}
            {notices.length > 0 && <section className="notices"><h2>Updates</h2><ul>{notices.map((notice) => <li key={notice.id}>{notice.message} <small>Order {notice.orderId.slice(0, 8)}</small></li>)}</ul></section>}
          </>}
        </>}
        {page === 'admin' && user?.role === 'admin' && <AdminPanel categories={categories} />}
      </section>}
    </main>
    <footer><strong>Form & Field</strong><span>Everyday goods</span></footer>
    {detail && <dialog ref={dialog} aria-labelledby="detail-title" onClose={() => setDetail(null)} onClick={(event) => {
      if (event.target === event.currentTarget) setDetail(null);
    }}>
        <button autoFocus className="dialog-close" aria-label="Close details" onClick={() => setDetail(null)}>×</button>
        <ProductPhoto product={detail} sizes="(max-width: 680px) 100vw, 440px" />
        <div className="detail-copy"><p className="eyebrow">{detail.categoryName}</p><h2 id="detail-title">{detail.name}</h2><p>{detail.description}</p><p><strong>{money(detail.price, detail.currency)}</strong></p>
          {stock && <p>{stock.availableQuantity > 0 ? `${stock.availableQuantity} available` : 'Out of stock'}</p>}
          <button className="button" disabled={stock?.availableQuantity === 0} onClick={() => { add(detail); setDetail(null); }}>Add to bag</button>
        </div>
    </dialog>}
  </>;
}
