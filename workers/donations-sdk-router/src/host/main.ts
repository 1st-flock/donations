/**
 * Entry point of the router image: `node server.mjs`.
 *
 * Reads the bundle bucket with a credential that can only read it, and serves
 * on PORT (8080). On SIGTERM it stops taking connections and lets the ones in
 * flight finish; every response is a bounded read from memory or the bucket.
 */

import worker from "../index";
import { R2Bundles } from "./bundles";
import { createRouterServer } from "./server";

const REQUIRED = ["R2_ACCOUNT_ID", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];

const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`missing configuration: ${missing.join(", ")}`);
  process.exit(2);
}

const bundles = new R2Bundles({
  accountId: process.env.R2_ACCOUNT_ID!,
  bucket: process.env.R2_BUCKET!,
  accessKeyId: process.env.R2_ACCESS_KEY_ID!,
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
});

const server = createRouterServer(worker, bundles);
const port = Number(process.env.PORT ?? 8080);
server.listen(port, () => console.log(`donations-sdk-router listening on ${port}`));

process.on("SIGTERM", () => {
  console.log("SIGTERM: closing");
  server.close(() => process.exit(0));
  // Keep-alive connections from the load balancer would hold close() open.
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 20_000).unref();
});
