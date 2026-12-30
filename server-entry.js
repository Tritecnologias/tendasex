import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";

// Load .env file if present (Coolify injects runtime vars this way)
try {
  const envContent = readFileSync(".env", "utf-8");
  for (const line of envContent.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
} catch (e) {
  // No .env file, that's ok
}

// Dynamic import so env vars are set before module loads
const { default: handler } = await import("./dist/server/server.js");

const port = process.env.PORT || 3000;
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const clientDir = join(__dirname, "dist", "client");

const MIME_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".map": "application/json",
};

function tryServeStatic(req, res) {
  const url = new URL(req.url, `http://localhost`);
  const pathname = url.pathname;

  // Only serve from /assets/ path (Vite output) and /favicon.ico
  if (!pathname.startsWith("/assets/") && pathname !== "/favicon.ico") {
    return false;
  }

  const filePath = join(clientDir, pathname);

  try {
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      return false;
    }

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const content = readFileSync(filePath);

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": content.length,
      "Cache-Control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=3600",
    });
    res.end(content);
    return true;
  } catch {
    return false;
  }
}

async function tryServeImage(req, res) {
  const url = new URL(req.url, `http://localhost`);
  const pathname = url.pathname;
  if (!pathname.startsWith("/images/")) return false;

  let fileName;
  try {
    fileName = decodeURIComponent(pathname.replace("/images/", ""));
  } catch {
    fileName = pathname.replace("/images/", "");
  }
  const localPath = join("/data/product-images", fileName);

  try {
    if (existsSync(localPath) && statSync(localPath).isFile()) {
      const ext = extname(localPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "image/jpeg";
      const content = readFileSync(localPath);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": content.length,
        "Cache-Control": "public, max-age=86400, immutable",
      });
      res.end(content);
      return true;
    }
  } catch {}

  // Fallback para o servidor original com auto-cache em disco
  const fallbackHost = process.env.IMAGE_FALLBACK_URL || "https://sexy.tritecnologias.com.br";
  try {
    const remoteUrl = fallbackHost.replace(/\/$/, "") + pathname;
    const remoteRes = await fetch(remoteUrl);
    if (remoteRes.ok) {
      const arrayBuffer = await remoteRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const ext = extname(pathname).toLowerCase();
      const contentType = remoteRes.headers.get("content-type") || MIME_TYPES[ext] || "image/jpeg";

      try {
        mkdirSync("/data/product-images", { recursive: true });
        writeFileSync(localPath, buffer);
      } catch (saveErr) {}

      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": buffer.length,
        "Cache-Control": "public, max-age=86400, immutable",
      });
      res.end(buffer);
      return true;
    }
  } catch (err) {
    console.error("[image-fallback] Falha ao buscar imagem remota:", err.message);
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Image Not Found");
  return true;
}

const server = createServer(async (req, res) => {
  // Try static assets first
  if (tryServeStatic(req, res)) return;

  // Try product images with automatic remote fallback and caching
  if (await tryServeImage(req, res)) return;

  // Supabase proxy — all client-side Supabase calls go through here to avoid CORS
  if (req.url?.startsWith("/supabase/")) {
    try {
      const supabaseUrl = process.env.SUPABASE_URL || "";
      const targetPath = req.url.replace("/supabase/", "/");
      const targetUrl = supabaseUrl + targetPath;

      const headers = { ...req.headers };
      delete headers.host;
      delete headers.connection;
      delete headers["accept-encoding"];

      const bodyChunks = [];
      req.on("data", (chunk) => bodyChunks.push(chunk));
      await new Promise((resolve) => req.on("end", resolve));
      const body = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;

      const proxyRes = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: req.method !== "GET" && req.method !== "HEAD" ? body : undefined,
      });

      const resHeaders = {};
      proxyRes.headers.forEach((value, key) => { resHeaders[key] = value; });
      delete resHeaders["content-encoding"];
      delete resHeaders["content-length"];
      delete resHeaders["transfer-encoding"];
      // Add CORS headers
      resHeaders["access-control-allow-origin"] = "*";
      resHeaders["access-control-allow-methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
      resHeaders["access-control-allow-headers"] = "Authorization, Content-Type, apikey, x-client-info";

      if (req.method === "OPTIONS") {
        res.writeHead(204, resHeaders);
        res.end();
        return;
      }

      res.writeHead(proxyRes.status, resHeaders);
      const responseBody = await proxyRes.arrayBuffer();
      res.end(Buffer.from(responseBody));
      return;
    } catch (e) {
      console.error("[supabase-proxy] Error:", e.message);
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Proxy error" }));
      return;
    }
  }

  // Webhook Pagar.me v5
  if (req.url?.startsWith("/api/webhooks/pagarme") && req.method === "POST") {
    try {
      // 1. Validação opcional de Basic Auth (se configurada no Coolify + Pagar.me)
      const whUser = process.env.PAGARME_WEBHOOK_USER;
      const whPass = process.env.PAGARME_WEBHOOK_PASS;
      if (whUser && whPass) {
        const expected = "Basic " + Buffer.from(`${whUser}:${whPass}`).toString("base64");
        if (req.headers.authorization !== expected) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized" }));
          return;
        }
      }

      const bodyRaw = await new Promise((resolve) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => resolve(Buffer.concat(chunks).toString()));
      });
      const event = JSON.parse(bodyRaw || "{}");
      const type = event.type;
      const data = event.data || {};

      const statusMap = {
        "order.paid": "paid",
        "charge.paid": "paid",
        "order.payment_failed": "failed",
        "charge.payment_failed": "failed",
        "order.canceled": "cancelled",
        "charge.refunded": "refunded",
      };
      const paymentStatus = statusMap[type];

      if (!paymentStatus) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ignored: true, type }));
        return;
      }

      const supabaseUrl = process.env.SUPABASE_URL || "";
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      const { createClient } = await import("@supabase/supabase-js");
      const db = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const rawOrderId = data.metadata?.order_id || data.order?.metadata?.order_id || data.code || data.order?.code;
      const isUuid = typeof rawOrderId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawOrderId);
      const candidatePaymentIds = [
        data.payment_link?.id,
        data.payment_link_id,
        data.order?.payment_link?.id,
        data.order?.payment_link_id,
        data.code,
        data.order?.code,
        data.order?.id,
        data.id,
      ]
        .filter((v) => typeof v === "string" && v.length > 0);

      let order = null;
      if (isUuid) {
        const { data: found } = await db.from("orders").select("id, order_number, payment_status").eq("id", rawOrderId).maybeSingle();
        order = found;
      }
      if (!order && candidatePaymentIds.length > 0) {
        const { data: found } = await db.from("orders").select("id, order_number, payment_status").in("payment_id", candidatePaymentIds).maybeSingle();
        order = found;
      }

      // Pedido de outra loja (ex: tendasex.com.br) — ignora sem salvar nem logar dados de cliente
      if (!order) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ignored: true, reason: "order_not_found" }));
        return;
      }

      // 2. Confirmação server-to-server na API do Pagar.me (garante que o aviso é autêntico)
      const pagarmeSecret = process.env.PAGARME_SECRET_KEY;
      const pagarmeOrderId = data.order?.id || (typeof data.id === "string" && data.id.startsWith("or_") ? data.id : null);
      const pagarmeChargeId = typeof data.id === "string" && data.id.startsWith("ch_") ? data.id : null;
      if (pagarmeSecret && (pagarmeOrderId || pagarmeChargeId)) {
        const base = pagarmeSecret.startsWith("sk_test_")
          ? "https://sdx-api.pagar.me/core/v5"
          : "https://api.pagar.me/core/v5";
        const resourcePath = pagarmeOrderId ? `/orders/${pagarmeOrderId}` : `/charges/${pagarmeChargeId}`;
        const verifyRes = await fetch(`${base}${resourcePath}`, {
          headers: { Authorization: "Basic " + Buffer.from(`${pagarmeSecret}:`).toString("base64") },
        });
        if (!verifyRes.ok) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Could not verify event with Pagar.me" }));
          return;
        }
        const verified = await verifyRes.json();
        const expectedRemoteStatus = paymentStatus === "paid" ? "paid" : paymentStatus === "cancelled" ? "canceled" : verified.status;
        if (paymentStatus === "paid" && verified.status !== expectedRemoteStatus) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Payment status mismatch" }));
          return;
        }
      }

      console.log("[webhook-pagarme]", type, { orderId: order.id, paymentStatus });

      if (order.payment_status !== "paid") {
        const updateData = {
          payment_status: paymentStatus,
          updated_at: new Date().toISOString(),
        };
        if (paymentStatus === "paid") {
          updateData.status = "confirmed";
        }
        await db.from("orders").update(updateData).eq("id", order.id);

        // Notifica admin (SMTP Umbler ou Resend) quando o pagamento for confirmado
        if (paymentStatus === "paid") {
          const adminEmail = process.env.ADMIN_ORDER_EMAIL || "tendasex@gmail.com";
          const from =
            process.env.EMAIL_FROM ||
            (process.env.SMTP_USER ? `Tenda Sex <${process.env.SMTP_USER}>` : "Tenda Sex <onboarding@resend.dev>");
          const appUrl = (process.env.APP_URL || "https://tendasex.com").replace(/\/$/, "");
          const subject = `✅ Pagamento confirmado — Pedido #${order.order_number || order.id}`;
          const html = `<p>O pagamento do pedido <strong>#${order.order_number || order.id}</strong> foi confirmado via Pagar.me.</p><p><a href="${appUrl}/admin/pedidos/${order.id}">Abrir pedido no painel →</a></p>`;

          if (process.env.SMTP_HOST) {
            import("nodemailer")
              .then(({ default: nodemailer }) => {
                const transporter = nodemailer.createTransport({
                  host: process.env.SMTP_HOST,
                  port: Number(process.env.SMTP_PORT || 587),
                  secure: process.env.SMTP_SECURE === "true",
                  auth: {
                    user: process.env.SMTP_USER,
                    pass: process.env.SMTP_PASS,
                  },
                });
                return transporter.sendMail({ from, to: adminEmail, subject, html });
              })
              .catch((e) => console.error("[webhook-pagarme] SMTP error:", e.message));
          } else if (process.env.RESEND_API_KEY && !process.env.RESEND_API_KEY.includes("xxxx")) {
            fetch("https://api.resend.com/emails", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ from, to: [adminEmail], subject, html }),
            }).catch((e) => console.error("[webhook-pagarme] Resend error:", e.message));
          }
        }
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    } catch (e) {
      console.error("[webhook-pagarme] Error:", e.message);
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Erro interno" }));
      return;
    }
  }

  // Custom API endpoints (bypass TanStack Start handler)
  if (req.url?.startsWith("/api/auth/")) {
    try {
      const url = new URL(req.url, `http://localhost`);
      const bodyRaw = await new Promise((resolve) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => resolve(Buffer.concat(chunks).toString()));
      });
      const body = JSON.parse(bodyRaw);

      const supabaseUrl = process.env.SUPABASE_URL || "";
      const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

      const { createClient } = await import("@supabase/supabase-js");
      const supabase = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      let result;
      if (url.pathname === "/api/auth/login") {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: body.email,
          password: body.password,
        });
        result = error ? { error: error.message, session: null } : { error: null, session: data.session };
      } else if (url.pathname === "/api/auth/register") {
        if (serviceRoleKey) {
          const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });
          const { data: createData, error: createError } = await supabaseAdmin.auth.admin.createUser({
            email: body.email,
            password: body.password,
            email_confirm: true,
            user_metadata: { name: body.name },
          });
          if (createError) {
            result = { error: createError.message, session: null };
          } else {
            const { data: loginData, error: loginError } = await supabase.auth.signInWithPassword({
              email: body.email,
              password: body.password,
            });
            result = loginError
              ? { error: loginError.message, session: null }
              : { error: null, session: loginData.session };
          }
        } else {
          const { data, error } = await supabase.auth.signUp({
            email: body.email,
            password: body.password,
            options: { data: { name: body.name } },
          });
          result = error ? { error: error.message, session: null } : { error: null, session: data.session };
        }
      } else {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }

      res.writeHead(result.error ? 401 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Erro interno", session: null }));
      return;
    }
  }

  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }

    const body =
      req.method !== "GET" && req.method !== "HEAD"
        ? await new Promise((resolve) => {
            const chunks = [];
            req.on("data", (chunk) => chunks.push(chunk));
            req.on("end", () => resolve(Buffer.concat(chunks)));
          })
        : undefined;

    const request = new Request(url.toString(), {
      method: req.method,
      headers,
      body,
      duplex: "half",
    });

    // Debug: log server function calls
    if (url.pathname.includes("_server")) {
      console.log(`[server-fn] ${req.method} ${url.pathname}`);
    }

    const response = await (typeof handler === "function" ? handler(request) : handler.fetch(request));

    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));

    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } else {
      const text = await response.text();
      res.end(text);
    }
  } catch (err) {
    console.error("Server error:", err);
    res.writeHead(500);
    res.end("Internal Server Error");
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`🚀 Server listening on http://0.0.0.0:${port}`);
});
