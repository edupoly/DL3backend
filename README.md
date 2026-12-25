# File-backed ecommerce API

Express backend for a React storefront using DummyJSON as its product catalog. Accounts, carts, wishlists, addresses, and orders persist in `data/store.json`. No database is required.

## Start

Requires Node.js 18 or newer.

```sh
npm install
cp .env.example .env
# Set JWT_SECRET in .env to a random string of at least 32 characters
npm run dev
```

The API runs at `http://localhost:4000`. Configure `CORS_ORIGIN` with comma-separated React app origins. Keep `.env` and `data/store.json` private and back up the data file. This file store is designed for **one server process**; use a database if you need multiple instances, large catalogs, or high write volume. Product browsing and checkout require DummyJSON to be reachable. Checkout creates an unpaid order; this API does not charge a payment method or reserve inventory.

## API

All paths start with `/api`. Send `Authorization: Bearer <token>` for routes marked **auth**. JSON is used for request and response bodies. Errors have the shape `{ "error": "message" }`.

| Method | Path | Body or query | Description |
| --- | --- | --- | --- |
| GET | `/health` | | Health check |
| POST | `/auth/register` | `name`, `email`, `password` | Create account, return token |
| POST | `/auth/login` | `email`, `password` | Return token |
| GET | `/auth/me` | auth | Current profile |
| PATCH | `/auth/me` | auth; `name` | Update profile |
| POST | `/auth/change-password` | auth; `currentPassword`, `newPassword` | Change password |
| GET | `/products` | `limit`, `skip`, `sortBy`, `order`, `select` | Product list |
| GET | `/products/search` | `q`, `limit`, `skip` | Search products |
| GET | `/products/categories` | | Categories |
| GET | `/products/category/:category` | `limit`, `skip` | Category products |
| GET | `/products/:id` | | Product detail |
| GET | `/cart` | auth | Cart items |
| POST | `/cart/items` | auth; `productId`, optional `quantity` | Add item |
| PATCH | `/cart/items/:productId` | auth; `quantity` | Set quantity |
| DELETE | `/cart/items/:productId` | auth | Remove item |
| DELETE | `/cart` | auth | Clear cart |
| GET | `/wishlist` | auth | Wishlist products |
| POST | `/wishlist/items` | auth; `productId` | Add product |
| DELETE | `/wishlist/items/:productId` | auth | Remove product |
| GET | `/addresses` | auth | Saved addresses |
| POST | `/addresses` | auth; address fields | Add address |
| PUT | `/addresses/:id` | auth; address fields | Replace address |
| DELETE | `/addresses/:id` | auth | Delete address |
| GET | `/orders` | auth | Order history |
| GET | `/orders/:id` | auth | Order detail |
| POST | `/orders` | auth; `addressId` | Checkout cart |
| POST | `/orders/:id/cancel` | auth | Cancel placed order |

Address fields: `fullName`, `phone`, `line1`, `city`, `state`, `postalCode`, `country` are required. `label`, `line2`, and `isDefault` are optional.

## React example

```js
const API = 'http://localhost:4000/api';
const { token } = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
}).then(r => r.json());

const cart = await fetch(`${API}/cart`, {
  headers: { Authorization: `Bearer ${token}` },
}).then(r => r.json());
```

Use the returned token for authenticated requests. Store it carefully in the client; tokens remain valid until expiry even after a password change. For production deployment, serve over HTTPS and set a strong secret.
