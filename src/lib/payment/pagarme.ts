import type { Order, OrderItem } from "@/lib/types";

function getPagarmeBase(secretKey: string) {
  return secretKey.startsWith("sk_test_")
    ? "https://sdx-api.pagar.me/core/v5"
    : "https://api.pagar.me/core/v5";
}

function pagarmeHeaders(secretKey: string) {
  const basic = Buffer.from(`${secretKey}:`).toString("base64");
  return {
    Authorization: `Basic ${basic}`,
    "Content-Type": "application/json",
  };
}

function buildCustomer(order: Order) {
  const digitsPhone = (order.customer_phone ?? "").replace(/\D/g, "");
  const ddd = digitsPhone.length >= 10 ? digitsPhone.slice(0, 2) : "11";
  const number = digitsPhone.length >= 10 ? digitsPhone.slice(2) : "999999999";

  return {
    name: order.customer_name,
    email: order.customer_email,
    type: "individual",
    document: (order.customer_cpf ?? "").replace(/\D/g, ""),
    phones: {
      mobile_phone: {
        country_code: "55",
        area_code: ddd,
        number,
      },
    },
  };
}

/**
 * Cria um Link de Pagamento (Checkout hospedado Pagar.me v5) para Cartão de Crédito.
 */
export async function createCardPaymentLink(
  order: Order,
  items: OrderItem[],
  secretKey: string,
  appUrl: string,
) {
  const totalCents = Math.round(order.total * 100);
  const hasAdjustment = order.discount > 0 || order.shipping_cost > 0;

  const cartItems = hasAdjustment
    ? [
        {
          name: `Pedido ${order.order_number}`,
          amount: totalCents,
          default_quantity: 1,
        },
      ]
    : items.map((item) => ({
        name: `${item.product_name} (${item.size})`,
        amount: Math.round(item.unit_price * 100),
        default_quantity: item.quantity,
      }));

  // Gera opções de parcelamento (1x até 6x)
  const maxInstallments = 6;
  const installments = Array.from({ length: maxInstallments }, (_, i) => ({
    number: i + 1,
    total: totalCents,
  }));

  const res = await fetch(`${getPagarmeBase(secretKey)}/paymentlinks`, {
    method: "POST",
    headers: pagarmeHeaders(secretKey),
    body: JSON.stringify({
      type: "order",
      name: `Pedido ${order.order_number}`,
      is_building: false,
      max_paid_sessions: 1,
      payment_settings: {
        accepted_payment_methods: ["credit_card"],
        credit_card_settings: {
          operation_type: "auth_and_capture",
          installments,
        },
      },
      cart_settings: {
        items: cartItems,
      },
      customer_settings: {
        customer: buildCustomer(order),
      },
      layout_settings: {
        primary_color: "#e11d48",
      },
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        success_url: `${appUrl}/sucesso?id=${order.id}`,
      },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || JSON.stringify(data.errors ?? data));
  }

  return {
    paymentId: data.id as string,
    redirectUrl: data.url as string,
    status: "pending" as const,
  };
}

/**
 * Cria cobrança de Cartão de Crédito transparente via Pagar.me v5 (/orders + card_token).
 */
export async function createCardOrder(
  order: Order,
  secretKey: string,
  cardToken: string,
  installments = 1,
) {
  const totalCents = Math.round(order.total * 100);
  const res = await fetch(`${getPagarmeBase(secretKey)}/orders`, {
    method: "POST",
    headers: pagarmeHeaders(secretKey),
    body: JSON.stringify({
      code: order.id,
      customer: {
        ...buildCustomer(order),
        address: {
          country: "BR",
          state: order.shipping_state ?? "SP",
          city: order.shipping_city ?? "São Paulo",
          neighborhood: order.shipping_neighborhood ?? "Centro",
          street: order.shipping_street ?? "",
          street_number: order.shipping_number ?? "S/N",
          zip_code: (order.shipping_cep ?? "").replace(/\D/g, ""),
          complement: order.shipping_complement ?? "",
        },
      },
      items: [
        {
          amount: totalCents,
          description: `Pedido ${order.order_number}`,
          quantity: 1,
          code: order.order_number,
        },
      ],
      payments: [
        {
          payment_method: "credit_card",
          credit_card: {
            installments: Math.max(1, Math.min(12, installments)),
            statement_descriptor: "SECRET DESIRE",
            card_token: cardToken,
            card: {
              billing_address: {
                country: "BR",
                state: order.shipping_state ?? "SP",
                city: order.shipping_city ?? "São Paulo",
                neighborhood: order.shipping_neighborhood ?? "Centro",
                street: order.shipping_street ?? "",
                street_number: order.shipping_number ?? "S/N",
                zip_code: (order.shipping_cep ?? "").replace(/\D/g, ""),
              },
            },
          },
        },
      ],
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
      },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || JSON.stringify(data.errors ?? data));
  }

  const chargeStatus = data.charges?.[0]?.status as string | undefined;
  const orderStatus = data.status as string | undefined;
  if (chargeStatus === "failed" || orderStatus === "failed") {
    const gatewayMsg =
      data.charges?.[0]?.last_transaction?.gateway_response?.errors?.[0]?.message ||
      data.charges?.[0]?.last_transaction?.acquirer_message ||
      "Pagamento recusado pela operadora do cartão.";
    throw new Error(gatewayMsg);
  }

  const isPaid = chargeStatus === "paid" || orderStatus === "paid";
  return {
    paymentId: data.id as string,
    status: (isPaid ? "paid" : "processing") as "paid" | "processing",
  };
}

/**
 * Cria cobrança PIX direta via Pagar.me v5 (/orders).
 */
export async function createPixOrder(order: Order, secretKey: string) {
  const totalCents = Math.round(order.total * 100);
  const res = await fetch(`${getPagarmeBase(secretKey)}/orders`, {
    method: "POST",
    headers: pagarmeHeaders(secretKey),
    body: JSON.stringify({
      code: order.id,
      customer: buildCustomer(order),
      items: [
        {
          amount: totalCents,
          description: `Pedido ${order.order_number}`,
          quantity: 1,
          code: order.order_number,
        },
      ],
      payments: [
        {
          payment_method: "pix",
          pix: {
            expires_in: 1800,
          },
        },
      ],
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
      },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || JSON.stringify(data.errors ?? data));
  }

  const tx = data.charges?.[0]?.last_transaction;
  return {
    paymentId: data.id as string,
    qrCode: tx?.qr_code as string | undefined,
    qrCodeBase64: tx?.qr_code_url as string | undefined,
    expiresAt: tx?.expires_at as string | undefined,
    status: "pending" as const,
  };
}

/**
 * Cria cobrança Boleto direta via Pagar.me v5 (/orders).
 */
export async function createBoletoOrder(order: Order, secretKey: string) {
  const totalCents = Math.round(order.total * 100);
  const due = new Date();
  due.setDate(due.getDate() + 3);

  const res = await fetch(`${getPagarmeBase(secretKey)}/orders`, {
    method: "POST",
    headers: pagarmeHeaders(secretKey),
    body: JSON.stringify({
      code: order.id,
      customer: {
        ...buildCustomer(order),
        address: {
          country: "BR",
          state: order.shipping_state ?? "SP",
          city: order.shipping_city ?? "São Paulo",
          neighborhood: order.shipping_neighborhood ?? "Centro",
          street: order.shipping_street ?? "",
          street_number: order.shipping_number ?? "S/N",
          zip_code: (order.shipping_cep ?? "").replace(/\D/g, ""),
          complement: order.shipping_complement ?? "",
        },
      },
      items: [
        {
          amount: totalCents,
          description: `Pedido ${order.order_number}`,
          quantity: 1,
          code: order.order_number,
        },
      ],
      payments: [
        {
          payment_method: "boleto",
          boleto: {
            instructions: `Pedido ${order.order_number} — SD Comércio`,
            due_at: due.toISOString(),
            type: "DM",
          },
        },
      ],
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
      },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || JSON.stringify(data.errors ?? data));
  }

  const tx = data.charges?.[0]?.last_transaction;
  return {
    paymentId: data.id as string,
    barcode: tx?.line as string | undefined,
    barcodeUrl: tx?.pdf as string | undefined,
    expiresAt: tx?.due_at as string | undefined,
    status: "pending" as const,
  };
}
