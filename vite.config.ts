import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { createClient } from "@supabase/supabase-js";

function devApiAuthPlugin(env: Record<string, string>): Plugin {
  return {
    name: "dev-api-auth-plugin",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.startsWith("/api/webhooks/pagarme") && req.method === "POST") {
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
            }
            const event = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {};
            const type = event.type as string | undefined;
            const data = (event.data ?? {}) as Record<string, any>;

            const statusMap: Record<string, string> = {
              "order.paid": "paid",
              "charge.paid": "paid",
              "order.payment_failed": "failed",
              "charge.payment_failed": "failed",
              "order.canceled": "cancelled",
              "charge.refunded": "refunded",
            };
            const paymentStatus = type ? statusMap[type] : undefined;

            if (!paymentStatus) {
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ ignored: true, type }));
              return;
            }

            const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
            const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
            const db = createClient(supabaseUrl, serviceKey, {
              auth: { persistSession: false, autoRefreshToken: false },
            });

            const orderId = data.metadata?.order_id || data.order?.metadata?.order_id || data.code || data.order?.code;
            const paymentId = data.payment_link?.id || data.order?.payment_link?.id || data.order?.id || data.id;

            let order: { id: string; payment_status: string } | null = null;
            if (orderId) {
              const { data: found } = await db.from("orders").select("id, payment_status").eq("id", orderId).maybeSingle();
              order = found;
            }
            if (!order && paymentId) {
              const { data: found } = await db.from("orders").select("id, payment_status").eq("payment_id", String(paymentId)).maybeSingle();
              order = found;
            }

            if (order && order.payment_status !== "paid") {
              const updateData: Record<string, string> = {
                payment_status: paymentStatus,
                updated_at: new Date().toISOString(),
              };
              if (paymentStatus === "paid") {
                updateData.status = "confirmed";
              }
              await db.from("orders").update(updateData).eq("id", order.id);
            }

            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
            return;
          } catch {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Erro interno" }));
            return;
          }
        }

        if (!req.url?.startsWith("/api/auth/")) {
          return next();
        }

        try {
          const url = new URL(req.url, "http://localhost");
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
          }
          const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString()) : {};

          const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
          const anonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";
          const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

          const supabase = createClient(supabaseUrl, anonKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          });

          let result: { error: string | null; session: any };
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
              const { error: createError } = await supabaseAdmin.auth.admin.createUser({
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
            res.statusCode = 404;
            res.end("Not Found");
            return;
          }

          res.statusCode = result.error ? 401 : 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(result));
        } catch (e) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Erro interno", session: null }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tailwindcss(),
      tanstackStart(),
      react(),
      devApiAuthPlugin(env),
    ],
    resolve: {
      alias: {
        "@": `${process.cwd()}/src`,
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    server: {
      host: "::",
      port: 3000,
      proxy: {
        "/supabase": {
          target: env.SUPABASE_URL || env.VITE_SUPABASE_URL || "https://ehvefjyjhnnkiouaawwi.supabase.co",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/supabase/, ""),
        },
        "/images": {
          target: "https://sexy.tritecnologias.com.br",
          changeOrigin: true,
        },
      },
    },
  };
});

