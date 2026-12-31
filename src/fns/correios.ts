/**
 * Integração com Correios API v2
 *
 * Fluxo: autenticar com cartão de postagem → criar pré-postagem → retornar
 *        etiqueta (código de rastreio) + PDF da etiqueta.
 *
 * Docs: https://www.correios.com.br/atendimento/developers
 * Homologação: https://apihom.correios.com.br
 * Produção:    https://api.correios.com.br
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createSupabaseAdmin } from "@/lib/supabase";
import { DEFAULT_FREE_FROM, isTestShippingTarget, TEST_SHIPPING_COST } from "@/lib/shipping";
import type { Order } from "@/lib/types";

// ─── Tipos ────────────────────────────────────────────────────────────────────

export type CorreiosSettings = {
  /** Login do sistema Correios (e-mail ou CPF/CNPJ) */
  usuario: string;
  /** Senha do sistema Correios */
  senha: string;
  /** Número do cartão de postagem (contratado) */
  cartaoPostagem: string;
  /** Número do contrato */
  contrato: string;
  // ── Dados do remetente ──────────────────────────────────────────────────
  remetenteNome: string;
  remetenteCpfCnpj: string;
  remetenteCep: string;
  remetenteLogradouro: string;
  remetenteNumero: string;
  remetenteBairro: string;
  remetenteCidade: string;
  remetenteUf: string;
  remetenteEmail: string;
  // ── Padrões de embalagem ────────────────────────────────────────────────
  /** Código do serviço: 03220=SEDEX, 03298=PAC, 03158=SEDEX10, 04316=Mini */
  codigoServico: string;
  /** Peso em gramas */
  pesoGramas: number;
  /** Comprimento em cm */
  comprimentoCm: number;
  /** Altura em cm */
  alturaCm: number;
  /** Largura em cm */
  larguraCm: number;
  /** Ambiente da API */
  ambiente: "producao" | "homologacao";
};

const DEFAULT_CORREIOS: CorreiosSettings = {
  usuario: "",
  senha: "",
  cartaoPostagem: "",
  contrato: "",
  remetenteNome: "",
  remetenteCpfCnpj: "",
  remetenteCep: "",
  remetenteLogradouro: "",
  remetenteNumero: "",
  remetenteBairro: "",
  remetenteCidade: "",
  remetenteUf: "",
  remetenteEmail: "",
  codigoServico: "03298",
  pesoGramas: 300,
  comprimentoCm: 20,
  alturaCm: 20,
  larguraCm: 20,
  ambiente: "homologacao",
};

export const CORREIOS_SERVICES = [
  { code: "03220", label: "SEDEX" },
  { code: "03298", label: "PAC" },
  { code: "03158", label: "SEDEX 10" },
  { code: "04316", label: "Mini Envios" },
] as const;

// ─── Settings CRUD ────────────────────────────────────────────────────────────

export const getCorreiosSettings = createServerFn()
  .handler(async (): Promise<CorreiosSettings> => {
    const db = createSupabaseAdmin();
    const { data } = await db
      .from("store_settings")
      .select("value")
      .eq("key", "correios_settings")
      .single();
    if (!data) return DEFAULT_CORREIOS;
    return { ...DEFAULT_CORREIOS, ...(data.value as Partial<CorreiosSettings>) };
  });

const CorreiosSettingsSchema = z.object({
  usuario: z.string(),
  senha: z.string(),
  cartaoPostagem: z.string(),
  contrato: z.string(),
  remetenteNome: z.string(),
  remetenteCpfCnpj: z.string(),
  remetenteCep: z.string(),
  remetenteLogradouro: z.string(),
  remetenteNumero: z.string(),
  remetenteBairro: z.string(),
  remetenteCidade: z.string(),
  remetenteUf: z.string(),
  remetenteEmail: z.string(),
  codigoServico: z.string(),
  pesoGramas: z.number().int().positive(),
  comprimentoCm: z.number().positive(),
  alturaCm: z.number().positive(),
  larguraCm: z.number().positive(),
  ambiente: z.enum(["producao", "homologacao"]),
});

export const updateCorreiosSettings = createServerFn()
  .inputValidator((input: unknown) => CorreiosSettingsSchema.parse(input))
  .handler(async ({ data }) => {
    const db = createSupabaseAdmin();
    const { error } = await db
      .from("store_settings")
      .upsert(
        { key: "correios_settings", value: data, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    if (error) throw new Error(error.message);
  });

// ─── Teste de conexão ─────────────────────────────────────────────────────────

export const testCorreiosConnection = createServerFn()
  .handler(async (): Promise<{ ok: boolean; message: string }> => {
    const db = createSupabaseAdmin();
    const { data: cfgRow } = await db
      .from("store_settings")
      .select("value")
      .eq("key", "correios_settings")
      .single();

    if (!cfgRow?.value) return { ok: false, message: "Correios não configurado." };
    const settings = { ...DEFAULT_CORREIOS, ...(cfgRow.value as Partial<CorreiosSettings>) };

    if (!settings.usuario || !settings.senha || !settings.cartaoPostagem) {
      return { ok: false, message: "Credenciais incompletas." };
    }

    try {
      await authenticateCorreios(settings);
      return { ok: true, message: "Conexão com Correios estabelecida com sucesso!" };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Falha na conexão" };
    }
  });

// ─── Helpers internos da API Correios ─────────────────────────────────────────

function getBaseUrl(ambiente: "producao" | "homologacao") {
  return ambiente === "producao"
    ? "https://api.correios.com.br"
    : "https://apihom.correios.com.br";
}

async function authenticateCorreios(settings: CorreiosSettings): Promise<string> {
  const credentials = Buffer.from(`${settings.usuario}:${settings.senha}`).toString("base64");
  const res = await fetch(`${getBaseUrl(settings.ambiente)}/token/v1/autentica/cartaopostagem`, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${credentials}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ numero: settings.cartaoPostagem }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Autenticação Correios falhou (${res.status}): ${text}`);
  }
  const data = await res.json() as { token?: string };
  if (!data.token) throw new Error("Token não retornado pela API dos Correios");
  return data.token;
}

export type PrePostagemOverrides = {
  codigoServico?: string;
  pesoGramas?: number;
  comprimentoCm?: number;
  alturaCm?: number;
  larguraCm?: number;
  valorDeclarado?: boolean;
  notaFiscal?: string;
};

async function createPrePostagem(
  token: string,
  settings: CorreiosSettings,
  order: Order,
  overrides?: PrePostagemOverrides,
): Promise<string> {
  const only = (s: string) => s.replace(/\D/g, "");
  const codigoServico = overrides?.codigoServico || settings.codigoServico;
  const peso = overrides?.pesoGramas || settings.pesoGramas || 300;
  const comprimento = overrides?.comprimentoCm || settings.comprimentoCm || 20;
  const altura = overrides?.alturaCm || settings.alturaCm || 20;
  const largura = overrides?.larguraCm || settings.larguraCm || 20;
  const nf = overrides?.notaFiscal?.trim() ?? "";

  const servicosAdicionais: { codigoServicoAdicional: string; valorDeclarado?: string }[] = [];
  if (overrides?.valorDeclarado) {
    // 064 = Valor Declarado SEDEX | 019 = Valor Declarado PAC / Encomenda
    const codVd = codigoServico === "03220" ? "064" : "019";
    servicosAdicionais.push({
      codigoServicoAdicional: codVd,
      valorDeclarado: Number(order.total).toFixed(2),
    });
  }

  const body = {
    idLote: `BS-${Date.now()}`,
    remetente: {
      nome: settings.remetenteNome,
      cpfCnpj: only(settings.remetenteCpfCnpj),
      cep: only(settings.remetenteCep),
      logradouro: settings.remetenteLogradouro,
      numero: settings.remetenteNumero,
      bairro: settings.remetenteBairro,
      cidade: settings.remetenteCidade,
      uf: settings.remetenteUf,
      email: settings.remetenteEmail,
    },
    itens: [
      {
        codigoServico,
        destinatario: {
          nome: order.customer_name,
          cpfCnpj: only(order.customer_cpf ?? ""),
          cep: only(order.shipping_cep ?? ""),
          logradouro: order.shipping_street ?? "",
          numero: order.shipping_number ?? "",
          complemento: order.shipping_complement ?? "",
          bairro: order.shipping_neighborhood ?? "",
          cidade: order.shipping_city ?? "",
          uf: order.shipping_state ?? "",
          email: order.customer_email,
        },
        objeto: {
          tipo: "2", // caixa / embrulho
          peso: String(Math.round(peso)),
          comprimento: String(Math.round(comprimento)),
          altura: String(Math.round(altura)),
          largura: String(Math.round(largura)),
          diametro: "0",
        },
        notaFiscal: nf,
        observacao: `Pedido ${order.order_number}`,
        servicosAdicionais,
      },
    ],
  };

  const res = await fetch(`${getBaseUrl(settings.ambiente)}/preatendimento/v1/pre-postagens`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Erro ao criar pré-postagem (${res.status}): ${text}`);
  }

  const data = await res.json() as { itens?: { etiqueta?: string }[] };
  const etiqueta = data.itens?.[0]?.etiqueta;
  if (!etiqueta) throw new Error("Etiqueta (código de rastreio) não retornada pela API");
  return etiqueta;
}

async function fetchLabelPdf(
  token: string,
  settings: CorreiosSettings,
  etiqueta: string,
): Promise<string> {
  try {
    const res = await fetch(
      `${getBaseUrl(settings.ambiente)}/preatendimento/v1/pre-postagens/etiquetas/${etiqueta}/pdf`,
      { headers: { "Authorization": `Bearer ${token}` } },
    );
    if (!res.ok) return "";
    const buffer = await res.arrayBuffer();
    return `data:application/pdf;base64,${Buffer.from(buffer).toString("base64")}`;
  } catch {
    return ""; // PDF é best-effort — o tracking code já foi obtido
  }
}

// ─── Função principal ─────────────────────────────────────────────────────────

export type CorreiosLabelResult = {
  trackingCode: string;
  /** data:application/pdf;base64,... — vazio se PDF indisponível */
  labelPdfBase64: string;
};

const GenerateLabelInput = z.union([
  z.string().transform((orderId) => ({ orderId })),
  z.object({
    orderId: z.string(),
    codigoServico: z.string().optional(),
    pesoGramas: z.number().int().positive().optional(),
    comprimentoCm: z.number().positive().optional(),
    alturaCm: z.number().positive().optional(),
    larguraCm: z.number().positive().optional(),
    valorDeclarado: z.boolean().optional(),
    notaFiscal: z.string().optional(),
  }),
]);

export const generateCorreiosLabel = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => GenerateLabelInput.parse(input))
  .handler(async ({ data }): Promise<CorreiosLabelResult> => {
    const { orderId, ...overrides } = data;
    const db = createSupabaseAdmin();

    // 1. Carregar pedido
    const { data: orderRow, error: orderErr } = await db
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .single();
    if (orderErr || !orderRow) throw new Error("Pedido não encontrado");
    const order = orderRow as Order;

    if (!order.shipping_cep) {
      throw new Error("Pedido sem endereço de entrega — preencha os dados antes de gerar a etiqueta.");
    }

    // 2. Carregar configurações Correios
    const { data: cfgRow } = await db
      .from("store_settings")
      .select("value")
      .eq("key", "correios_settings")
      .single();

    if (!cfgRow?.value) {
      throw new Error("Correios não configurado. Acesse Configurações → Correios.");
    }
    const settings = { ...DEFAULT_CORREIOS, ...(cfgRow.value as Partial<CorreiosSettings>) };

    if (!settings.usuario || !settings.senha || !settings.cartaoPostagem) {
      throw new Error("Credenciais Correios incompletas. Configure em Configurações → Correios.");
    }
    if (!settings.remetenteNome || !settings.remetenteCep) {
      throw new Error("Dados do remetente incompletos. Configure em Configurações → Correios.");
    }

    // 3. Autenticar
    const token = await authenticateCorreios(settings);

    // 4. Criar pré-postagem → código de rastreio
    const etiqueta = await createPrePostagem(token, settings, order, overrides);

    // 5. Baixar PDF (best-effort)
    const labelPdfBase64 = await fetchLabelPdf(token, settings, etiqueta);

    // 6. Persistir código de rastreio + mudar status para "enviado"
    await db
      .from("orders")
      .update({
        tracking_code: etiqueta,
        status: "shipped",
        updated_at: new Date().toISOString(),
      })
      .eq("id", orderId);

    return { trackingCode: etiqueta, labelPdfBase64 };
  });

export const cancelCorreiosLabel = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ orderId: z.string(), trackingCode: z.string().min(1) }).parse(input))
  .handler(async ({ data }): Promise<void> => {
    const db = createSupabaseAdmin();
    const { data: cfgRow } = await db
      .from("store_settings")
      .select("value")
      .eq("key", "correios_settings")
      .single();

    if (!cfgRow?.value) {
      throw new Error("Correios não configurado.");
    }
    const settings = { ...DEFAULT_CORREIOS, ...(cfgRow.value as Partial<CorreiosSettings>) };
    const token = await authenticateCorreios(settings);
    const baseUrl = getBaseUrl(settings.ambiente);

    const headers = { Authorization: `Bearer ${token}` };
    let res = await fetch(`${baseUrl}/preatendimento/v1/pre-postagens/${encodeURIComponent(data.trackingCode)}`, {
      method: "DELETE",
      headers,
    });
    if (res.status === 404 || res.status === 405) {
      res = await fetch(
        `${baseUrl}/preatendimento/v1/pre-postagens/etiquetas/${encodeURIComponent(data.trackingCode)}`,
        { method: "DELETE", headers },
      );
    }

    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => "");
      throw new Error(`Falha ao cancelar etiqueta nos Correios (${res.status}): ${text}`);
    }

    await db
      .from("orders")
      .update({
        tracking_code: null,
        status: "confirmed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.orderId);
  });

// ─── Cálculo de frete em tempo real (Preço + Prazo: PAC 03298 e SEDEX 03220) ──

export type ShippingQuoteOption = {
  code: string;
  label: string;
  price: number;
  days: number;
};

const QUOTE_SERVICES = [
  { code: "03298", label: "PAC" },
  { code: "03220", label: "SEDEX" },
] as const;

async function fetchSingleServiceQuote(
  token: string,
  settings: CorreiosSettings,
  code: string,
  label: string,
  cepDestino: string,
  pesoGramas: number,
): Promise<ShippingQuoteOption | null> {
  const baseUrl = getBaseUrl(settings.ambiente);
  const cepOrigem = settings.remetenteCep.replace(/\D/g, "");
  const cleanDestino = cepDestino.replace(/\D/g, "");
  if (cepOrigem.length !== 8 || cleanDestino.length !== 8) return null;

  const peso = Math.max(50, Math.min(30000, Math.round(pesoGramas)));
  const comp = Math.max(16, Math.round(settings.comprimentoCm || 20));
  const larg = Math.max(11, Math.round(settings.larguraCm || 20));
  const alt = Math.max(2, Math.round(settings.alturaCm || 20));

  const precoUrl = `${baseUrl}/preco/v1/nacional/${code}?cepOrigem=${cepOrigem}&cepDestino=${cleanDestino}&psObjeto=${peso}&tpObjeto=2&comprimento=${comp}&largura=${larg}&altura=${alt}`;
  const prazoUrl = `${baseUrl}/prazo/v1/nacional/${code}?cepOrigem=${cepOrigem}&cepDestino=${cleanDestino}`;

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };

  const [precoRes, prazoRes] = await Promise.all([
    fetch(precoUrl, { headers }),
    fetch(prazoUrl, { headers }),
  ]);

  if (!precoRes.ok) return null;
  const precoJson = (await precoRes.json()) as { pcFinal?: string | number; txErro?: string };
  if (precoJson.txErro || precoJson.pcFinal === undefined) return null;

  const rawPrice = Number(String(precoJson.pcFinal).replace(",", "."));
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) return null;

  let days = code === "03220" ? 3 : 7;
  if (prazoRes.ok) {
    const prazoJson = (await prazoRes.json()) as { prazoEntrega?: number; txErro?: string };
    if (!prazoJson.txErro && typeof prazoJson.prazoEntrega === "number" && prazoJson.prazoEntrega > 0) {
      days = prazoJson.prazoEntrega;
    }
  }

  return { code, label, price: Math.round(rawPrice * 100) / 100, days };
}

export async function getCorreiosQuotesServer(opts: {
  cepDestino: string;
  subtotal: number;
  cpf?: string | null;
  totalQty?: number;
  items?: { slug: string; quantity: number }[];
}): Promise<ShippingQuoteOption[]> {
  if (isTestShippingTarget(opts.cpf, opts.cepDestino)) {
    return [{ code: "03298", label: "PAC (Teste)", price: TEST_SHIPPING_COST, days: 3 }];
  }

  const db = createSupabaseAdmin();
  const [{ data: cfgRow }, { data: shipRow }] = await Promise.all([
    db.from("store_settings").select("value").eq("key", "correios_settings").single(),
    db.from("store_settings").select("value").eq("key", "shipping").single(),
  ]);

  if (!cfgRow?.value) return [];
  const settings = { ...DEFAULT_CORREIOS, ...(cfgRow.value as Partial<CorreiosSettings>) };
  if (!settings.usuario || !settings.senha || !settings.cartaoPostagem || !settings.remetenteCep) {
    return [];
  }

  const freeFrom = Number((shipRow?.value as { freeFrom?: number } | undefined)?.freeFrom ?? DEFAULT_FREE_FROM);
  const fallbackUnitWeight = settings.pesoGramas || 300;
  let pesoTotal = fallbackUnitWeight * Math.max(1, opts.totalQty ?? 1);

  if (opts.items && opts.items.length > 0) {
    try {
      const slugs = [...new Set(opts.items.map((i) => i.slug))];
      const { data: prodWeights, error: weightErr } = await db
        .from("products")
        .select("slug, weight_grams")
        .in("slug", slugs);
      if (!weightErr && prodWeights) {
        const weightMap = new Map<string, number>();
        for (const p of prodWeights as { slug: string; weight_grams: number | null }[]) {
          if (typeof p.weight_grams === "number" && p.weight_grams > 0) {
            weightMap.set(p.slug, p.weight_grams);
          }
        }
        pesoTotal = opts.items.reduce(
          (sum, item) => sum + (weightMap.get(item.slug) ?? fallbackUnitWeight) * item.quantity,
          0,
        );
      }
    } catch {
      /* fallback para peso padrão */
    }
  }

  try {
    const token = await authenticateCorreios(settings);
    const results = await Promise.all(
      QUOTE_SERVICES.map((svc) =>
        fetchSingleServiceQuote(token, settings, svc.code, svc.label, opts.cepDestino, pesoTotal),
      ),
    );
    const options = results.filter((r): r is ShippingQuoteOption => r !== null);
    if (options.length === 0) return [];

    // Se atingiu o frete grátis, a opção mais econômica (PAC) fica grátis
    if (opts.subtotal >= freeFrom && options.length > 0) {
      options.sort((a, b) => a.price - b.price);
      options[0] = { ...options[0], price: 0 };
    }
    return options;
  } catch (err) {
    console.warn("[correios] Fallback para tabela padrão:", err instanceof Error ? err.message : err);
    return [];
  }
}

export const quoteCorreiosShipping = createServerFn()
  .inputValidator((input: unknown) =>
    z.object({
      cepDestino: z.string().min(8),
      subtotal: z.number().nonnegative(),
      cpf: z.string().optional(),
      totalQty: z.number().int().positive().optional(),
      items: z.array(z.object({ slug: z.string(), quantity: z.number().int().positive() })).optional(),
    }).parse(input),
  )
  .handler(async ({ data }): Promise<ShippingQuoteOption[]> => {
    return getCorreiosQuotesServer(data);
  });
