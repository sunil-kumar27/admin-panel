# ShopEase backend and admin setup

The admin panel and storefront use the Express API in local development and a Vercel serverless API after deployment. MongoDB credentials stay on the server; the browser receives only an HttpOnly session cookie after sign-in.

## Local setup

1. Copy `backend/.env.example` to `backend/.env` and enter the Atlas URI, initial admin email, and a unique password with at least 12 characters. Keep `.env` private.
2. In Atlas, allow network access from the machine or hosting provider running the backend. Do not publish database credentials.
3. From the repository root run `npm.cmd install`, then `npm.cmd start` in PowerShell.
4. Visit `http://localhost:3000` for the shop and `http://localhost:3000/admin` for the admin panel.
5. On first server start, the initial Super Admin is created only if the `admins` collection has no accounts. Remove the bootstrap password from the deployment environment after initial setup.

## Vercel deployment

The root `vercel.json` builds the ShopEase pages and maps `/api/*` to `api/[...path].js`. In the Vercel project connected to this repository, add these Environment Variables for each required environment:

- `MONGODB_URI`: the Atlas connection string
- `MONGODB_DATABASE`: `shopease` (or your existing database name)
- `ADMIN_EMAIL`: initial Super Admin email, used only when the admins collection is empty
- `ADMIN_PASSWORD`: unique password of at least 12 characters, used only to bootstrap the first admin
- `ADMIN_NAME`: optional display name

Redeploy after adding variables. Then sign in at `/admin`. If Atlas rejects Vercel network connections, check the Atlas network access list and Vercel function logs. The UI reports API/database errors rather than substituting dashboard demo records.

## Data and safeguards

Collections are created on first connection: `products`, `categories`, `orders`, `customers`, `admins`, `sessions`, `coupons`, `returns`, `notifications`, `activityLogs`, `inventory`, and `settings`. Indexes enforce product/category/order/coupon identity and expire old sessions. Admin accounts use scrypt password hashes, role checks, HttpOnly cookies, and server-side sessions. `superAdmin`, `admin`, and `staff` roles are supported. Refund status is never changed to completed by return approval.

Checkout validates current catalog prices and stock in a MongoDB transaction. Orders reserve stock; cancelling an order restores stock. If the Atlas cluster does not support transactions or is unreachable, checkout returns an error instead of claiming success.

## Checks

Run `npm.cmd --prefix backend test` for the validation and password unit tests. The tests do not connect to a live Atlas database. Check `GET /api/health` for API availability.