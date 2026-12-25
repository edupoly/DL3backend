import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.JWT_SECRET = 'test-secret-that-is-longer-than-thirty-two-characters';
const directory = await mkdtemp(path.join(tmpdir(), 'ecommerce-api-'));
process.env.DATA_DIR = directory;
const { default: app } = await import('../src/app.js');
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  if (String(input).startsWith('https://dummyjson.com/products/')) {
    const id = Number(String(input).split('/').at(-1));
    return new Response(JSON.stringify({ id, title: `Product ${id}`, price: 12.5, thumbnail: 'image' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return originalFetch(input, options);
};
const server = app.listen(0);
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
async function request(method, route, body, token) {
  const response = await originalFetch(base + route, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}

test('account, cart, address, order, and user isolation persist to disk', async () => {
  try {
    const first = await request('POST', '/auth/register', { name: 'A', email: 'A@example.com', password: 'password123' });
    assert.equal(first.status, 201);
    assert.equal(first.data.user.email, 'a@example.com');
    assert.equal(first.data.user.passwordHash, undefined);
    const token = first.data.token;
    assert.equal((await request('GET', '/cart')).status, 401);
    assert.equal((await request('POST', '/auth/login', { email: 'a@example.com', password: 'wrong' })).status, 401);
    assert.equal((await request('POST', '/auth/login', { email: 'a@example.com', password: 'password123' })).status, 200);
    assert.equal((await request('POST', '/cart/items', { productId: 1, quantity: 2 }, token)).status, 201);
    const address = await request('POST', '/addresses', { fullName: 'A', phone: '123', line1: 'Street', city: 'City', state: 'State', postalCode: '12345', country: 'India' }, token);
    assert.equal(address.status, 201);
    const placed = await request('POST', '/orders', { addressId: address.data.id }, token);
    assert.equal(placed.status, 201);
    assert.equal(placed.data.total, 25);
    assert.equal((await request('GET', '/cart', null, token)).data.length, 0);
    assert.equal((await request('GET', '/orders', null, token)).data.length, 1);
    const second = await request('POST', '/auth/register', { name: 'B', email: 'b@example.com', password: 'password123' });
    assert.equal((await request('GET', `/orders/${placed.data.id}`, null, second.data.token)).status, 404);
    assert.equal((await request('GET', '/orders', null, second.data.token)).data.length, 0);
    const stored = JSON.parse(await readFile(path.join(directory, 'store.json'), 'utf8'));
    assert.equal(stored.orders.length, 1);
    assert.notEqual(stored.users[0].passwordHash, 'password123');
  } finally {
    server.close();
    globalThis.fetch = originalFetch;
    await rm(directory, { recursive: true, force: true });
  }
});
