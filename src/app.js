import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { readStore, updateStore } from './store.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
const origins = (process.env.CORS_ORIGIN || 'http://localhost:3000,http://localhost:5173').split(',').map(x => x.trim());
app.use(cors({ origin: (origin, callback) => callback(null, !origin || origins.includes(origin)) }));
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const fail = (status, message) => Object.assign(new Error(message), { status });
const publicUser = ({ passwordHash, ...user }) => user;
const emailOf = value => String(value || '').trim().toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const idOf = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const money = value => Math.round(value * 100) / 100;
const owner = (db, id) => db.users.find(user => user.id === id);

function auth(req, _res, next) {
  try {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
    if (!token) throw fail(401, 'Authentication required');
    req.userId = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] }).sub;
    next();
  } catch { next(fail(401, 'Invalid or expired token')); }
}
function tokenFor(user) {
  return jwt.sign({ sub: user.id }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
}
async function product(id) {
  const response = await fetch(`https://dummyjson.com/products/${id}`, { signal: AbortSignal.timeout(8000) });
  if (response.status === 404) throw fail(404, 'Product not found');
  if (!response.ok) throw fail(502, 'Product service unavailable');
  const item = await response.json();
  if (!item || !Number.isFinite(item.price)) throw fail(502, 'Invalid product response');
  return item;
}
async function catalog(req, res, endpoint) {
  const url = new URL(`https://dummyjson.com${endpoint}`);
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === 'string' && ['limit', 'skip', 'sortBy', 'order', 'q', 'select'].includes(key)) url.searchParams.set(key, value);
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw fail(response.status === 404 ? 404 : 502, 'Product service unavailable');
  res.json(await response.json());
}
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const { name, password } = req.body;
  const email = emailOf(req.body.email);
  if (typeof name !== 'string' || !name.trim() || name.length > 100 || !validEmail(email) || typeof password !== 'string' || password.length < 8) throw fail(400, 'Provide a name, valid email, and password of at least 8 characters');
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await updateStore(db => {
    if (db.users.some(x => x.email === email)) throw fail(409, 'Email already registered');
    const user = { id: randomUUID(), name: name.trim(), email, passwordHash, createdAt: new Date().toISOString() };
    db.users.push(user);
    return user;
  });
  res.status(201).json({ user: publicUser(user), token: tokenFor(user) });
}));
app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const db = await readStore();
  const user = db.users.find(x => x.email === emailOf(req.body.email));
  if (!user || typeof req.body.password !== 'string' || !await bcrypt.compare(req.body.password, user.passwordHash)) throw fail(401, 'Invalid email or password');
  res.json({ user: publicUser(user), token: tokenFor(user) });
}));
app.get('/api/auth/me', auth, asyncRoute(async (req, res) => {
  const user = owner(await readStore(), req.userId);
  if (!user) throw fail(401, 'User no longer exists');
  res.json(publicUser(user));
}));
app.patch('/api/auth/me', auth, asyncRoute(async (req, res) => {
  const { name } = req.body;
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw fail(400, 'Invalid name');
  const user = await updateStore(db => {
    const user = owner(db, req.userId);
    if (!user) throw fail(401, 'User no longer exists');
    user.name = name.trim();
    return user;
  });
  res.json(publicUser(user));
}));
app.post('/api/auth/change-password', auth, asyncRoute(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (typeof newPassword !== 'string' || newPassword.length < 8) throw fail(400, 'New password must have at least 8 characters');
  const hash = await bcrypt.hash(newPassword, 12);
  await updateStore(async db => {
    const user = owner(db, req.userId);
    if (!user || !await bcrypt.compare(currentPassword || '', user.passwordHash)) throw fail(401, 'Incorrect current password');
    user.passwordHash = hash;
  });
  res.json({ message: 'Password changed' });
}));
app.get('/api/products', asyncRoute((req, res) => catalog(req, res, '/products')));
app.get('/api/products/search', asyncRoute((req, res) => catalog(req, res, '/products/search')));
app.get('/api/products/categories', asyncRoute((req, res) => catalog(req, res, '/products/categories')));
app.get('/api/products/category/:category', asyncRoute((req, res) => catalog(req, res, `/products/category/${encodeURIComponent(req.params.category)}`)));
app.get('/api/products/:id', asyncRoute(async (req, res) => {
  const id = idOf(req.params.id);
  if (!id) throw fail(400, 'Invalid product ID');
  res.json(await product(id));
}));
app.get('/api/cart', auth, asyncRoute(async (req, res) => res.json((await readStore()).carts[req.userId] || [])));
app.post('/api/cart/items', auth, asyncRoute(async (req, res) => {
  const id = idOf(req.body.productId);
  const quantity = req.body.quantity === undefined ? 1 : Number(req.body.quantity);
  if (!id || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) throw fail(400, 'Invalid product ID or quantity');
  const item = await product(id);
  const cart = await updateStore(db => {
    const cart = db.carts[req.userId] ||= [];
    const existing = cart.find(x => x.productId === id);
    if (existing) {
      if (existing.quantity + quantity > 99) throw fail(400, 'Maximum quantity is 99');
      existing.quantity += quantity;
      existing.product = item;
    } else cart.push({ productId: id, quantity, product: item });
    return cart;
  });
  res.status(201).json(cart);
}));
app.patch('/api/cart/items/:productId', auth, asyncRoute(async (req, res) => {
  const id = idOf(req.params.productId), quantity = Number(req.body.quantity);
  if (!id || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) throw fail(400, 'Invalid product ID or quantity');
  const cart = await updateStore(db => {
    const cart = db.carts[req.userId] ||= [];
    const item = cart.find(x => x.productId === id);
    if (!item) throw fail(404, 'Cart item not found');
    item.quantity = quantity;
    return cart;
  });
  res.json(cart);
}));
app.delete('/api/cart/items/:productId', auth, asyncRoute(async (req, res) => {
  const id = idOf(req.params.productId);
  const cart = await updateStore(db => db.carts[req.userId] = (db.carts[req.userId] || []).filter(x => x.productId !== id));
  res.json(cart);
}));
app.delete('/api/cart', auth, asyncRoute(async (req, res) => {
  await updateStore(db => { db.carts[req.userId] = []; });
  res.status(204).end();
}));
app.get('/api/wishlist', auth, asyncRoute(async (req, res) => res.json((await readStore()).wishlists[req.userId] || [])));
app.post('/api/wishlist/items', auth, asyncRoute(async (req, res) => {
  const id = idOf(req.body.productId);
  if (!id) throw fail(400, 'Invalid product ID');
  const item = await product(id);
  const wishlist = await updateStore(db => {
    const wishlist = db.wishlists[req.userId] ||= [];
    if (!wishlist.some(x => x.id === id)) wishlist.push(item);
    return wishlist;
  });
  res.status(201).json(wishlist);
}));
app.delete('/api/wishlist/items/:productId', auth, asyncRoute(async (req, res) => {
  const id = idOf(req.params.productId);
  const wishlist = await updateStore(db => db.wishlists[req.userId] = (db.wishlists[req.userId] || []).filter(x => x.id !== id));
  res.json(wishlist);
}));
const addressFields = ['label', 'fullName', 'phone', 'line1', 'line2', 'city', 'state', 'postalCode', 'country'];
function addressInput(body) {
  const value = {};
  for (const field of addressFields) {
    if (body[field] !== undefined && (typeof body[field] !== 'string' || body[field].length > 200)) throw fail(400, `Invalid ${field}`);
    value[field] = (body[field] || '').trim();
  }
  if (['fullName', 'phone', 'line1', 'city', 'state', 'postalCode', 'country'].some(field => !value[field])) throw fail(400, 'Required address fields are missing');
  return value;
}
app.get('/api/addresses', auth, asyncRoute(async (req, res) => res.json((await readStore()).addresses[req.userId] || [])));
app.post('/api/addresses', auth, asyncRoute(async (req, res) => {
  const input = addressInput(req.body);
  const address = await updateStore(db => {
    const addresses = db.addresses[req.userId] ||= [];
    const address = { id: randomUUID(), ...input, isDefault: addresses.length === 0 || req.body.isDefault === true };
    if (address.isDefault) addresses.forEach(x => { x.isDefault = false; });
    addresses.push(address);
    return address;
  });
  res.status(201).json(address);
}));
app.put('/api/addresses/:id', auth, asyncRoute(async (req, res) => {
  const input = addressInput(req.body);
  const address = await updateStore(db => {
    const addresses = db.addresses[req.userId] ||= [];
    const address = addresses.find(x => x.id === req.params.id);
    if (!address) throw fail(404, 'Address not found');
    Object.assign(address, input);
    if (req.body.isDefault === true) {
      addresses.forEach(x => { x.isDefault = false; });
      address.isDefault = true;
    }
    return address;
  });
  res.json(address);
}));
app.delete('/api/addresses/:id', auth, asyncRoute(async (req, res) => {
  await updateStore(db => {
    const addresses = db.addresses[req.userId] ||= [];
    const index = addresses.findIndex(x => x.id === req.params.id);
    if (index < 0) throw fail(404, 'Address not found');
    const wasDefault = addresses[index].isDefault;
    addresses.splice(index, 1);
    if (wasDefault && addresses.length) addresses[0].isDefault = true;
  });
  res.status(204).end();
}));
app.get('/api/orders', auth, asyncRoute(async (req, res) => {
  const db = await readStore();
  res.json(db.orders.filter(x => x.userId === req.userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
}));
app.get('/api/orders/:id', auth, asyncRoute(async (req, res) => {
  const order = (await readStore()).orders.find(x => x.id === req.params.id && x.userId === req.userId);
  if (!order) throw fail(404, 'Order not found');
  res.json(order);
}));
app.post('/api/orders', auth, asyncRoute(async (req, res) => {
  const db = await readStore();
  const cart = db.carts[req.userId] || [];
  if (!cart.length) throw fail(400, 'Cart is empty');
  const address = (db.addresses[req.userId] || []).find(x => x.id === req.body.addressId);
  if (!address) throw fail(400, 'Select a saved address');
  const products = await Promise.all(cart.map(x => product(x.productId)));
  const order = await updateStore(db => {
    const liveCart = db.carts[req.userId] || [];
    if (!liveCart.length) throw fail(400, 'Cart is empty');
    const liveAddress = (db.addresses[req.userId] || []).find(x => x.id === req.body.addressId);
    if (!liveAddress) throw fail(400, 'Select a saved address');
    const items = liveCart.map(x => {
      const item = products.find(p => p.id === x.productId);
      if (!item) throw fail(409, 'Cart changed; retry checkout');
      return { productId: x.productId, title: item.title, thumbnail: item.thumbnail, price: item.price, quantity: x.quantity, subtotal: money(item.price * x.quantity) };
    });
    const order = { id: randomUUID(), userId: req.userId, items, address: { ...liveAddress }, total: money(items.reduce((sum, x) => sum + x.subtotal, 0)), status: 'placed', paymentStatus: 'unpaid', createdAt: new Date().toISOString() };
    db.orders.push(order);
    db.carts[req.userId] = [];
    return order;
  });
  res.status(201).json(order);
}));
app.post('/api/orders/:id/cancel', auth, asyncRoute(async (req, res) => {
  const order = await updateStore(db => {
    const order = db.orders.find(x => x.id === req.params.id && x.userId === req.userId);
    if (!order) throw fail(404, 'Order not found');
    if (order.status !== 'placed') throw fail(409, 'Order cannot be cancelled');
    order.status = 'cancelled';
    return order;
  });
  res.json(order);
}));
app.use((_req, _res, next) => next(fail(404, 'Route not found')));
app.use((error, _req, res, _next) => {
  if (error instanceof SyntaxError && error.status === 400) return res.status(400).json({ error: 'Invalid JSON' });
  if (error.name === 'AbortError' || error.name === 'TimeoutError' || error.cause?.code === 'ENOTFOUND') return res.status(502).json({ error: 'Product service unavailable' });
  if (!error.status) console.error(error);
  res.status(error.status || 500).json({ error: error.status ? error.message : 'Internal server error' });
});
export default app;
