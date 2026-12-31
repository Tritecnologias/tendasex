import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, ArrowLeft, Package, User, MapPin, CreditCard, Truck, Package2, FileDown, CheckCircle2, AlertCircle, Printer, XCircle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { getOrderById, updateOrderStatus } from "@/fns/orders";
import { generateCorreiosLabel, cancelCorreiosLabel, getCorreiosSettings, CORREIOS_SERVICES } from "@/fns/correios";
import { triggerShippingNotification } from "@/fns/whatsapp";
import { formatBRL } from "@/lib/cart";
import { AdminLayout } from "@/routes/admin/index";
import { toast } from "sonner";

export const Route = createFileRoute("/admin/pedidos/$id")({
  head: () => ({ meta: [{ title: "Detalhes do pedido — Admin" }] }),
  component: AdminOrderDetail,
});

const statusOptions = [
  { value: "pending", label: "Aguardando pagamento" },
  { value: "confirmed", label: "Confirmado" },
  { value: "processing", label: "Em preparação" },
  { value: "shipped", label: "Enviado" },
  { value: "delivered", label: "Entregue" },
  { value: "cancelled", label: "Cancelado" },
] as const;

function AdminOrderDetail() {
  const { id } = Route.useParams();
  const { user, profile, loading } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [newStatus, setNewStatus] = useState("");
  const [trackingCode, setTrackingCode] = useState("");
  const [notes, setNotes] = useState("");
  const [labelPdf, setLabelPdf] = useState("");

  // Conferência antes de gerar etiqueta Correios
  const [lblService, setLblService] = useState("03298");
  const [lblWeight, setLblWeight] = useState(300);
  const [lblLength, setLblLength] = useState(20);
  const [lblHeight, setLblHeight] = useState(20);
  const [lblWidth, setLblWidth] = useState(20);
  const [lblDeclaredValue, setLblDeclaredValue] = useState(false);
  const [lblNf, setLblNf] = useState("");

  const { data: correiosCfg } = useQuery({
    queryKey: ["correios-settings"],
    queryFn: () => getCorreiosSettings(),
    enabled: !!user && profile?.role === "admin",
  });

  useEffect(() => {
    if (correiosCfg) {
      setLblService(correiosCfg.codigoServico || "03298");
      setLblWeight(correiosCfg.pesoGramas || 300);
      setLblLength(correiosCfg.comprimentoCm || 20);
      setLblHeight(correiosCfg.alturaCm || 20);
      setLblWidth(correiosCfg.larguraCm || 20);
    }
  }, [correiosCfg]);

  useEffect(() => {
    if (!loading) {
      if (!user) navigate({ to: "/login" });
      else if (profile && profile.role !== "admin") navigate({ to: "/" });
    }
  }, [user, profile, loading, navigate]);

  const { data: order, isLoading } = useQuery({
    queryKey: ["admin-order", id],
    queryFn: () => getOrderById({ data: id }),
    enabled: !!user && profile?.role === "admin",
  });

  useEffect(() => {
    if (order) {
      setNewStatus(order.status);
      setTrackingCode(order.tracking_code ?? "");
      setNotes(order.notes ?? "");
    }
  }, [order]);

  const updateMut = useMutation({
    mutationFn: () =>
      updateOrderStatus({
        data: {
          orderId: id,
          status: newStatus as "pending",
          trackingCode: trackingCode || undefined,
          notes: notes || undefined,
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-order", id] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      toast.success("Pedido atualizado!");
      // Notifica cliente via WhatsApp quando marcado como Enviado
      if (newStatus === "shipped") {
        triggerShippingNotification({ data: id }).catch(console.error);
      }
    },
    onError: () => toast.error("Erro ao atualizar pedido"),
  });

  const labelMut = useMutation({
    mutationFn: () =>
      generateCorreiosLabel({
        data: {
          orderId: id,
          codigoServico: lblService,
          pesoGramas: lblWeight,
          comprimentoCm: lblLength,
          alturaCm: lblHeight,
          larguraCm: lblWidth,
          valorDeclarado: lblDeclaredValue,
          notaFiscal: lblNf || undefined,
        },
      }),
    onSuccess: ({ trackingCode: code, labelPdfBase64 }) => {
      setTrackingCode(code);
      setNewStatus("shipped");
      if (labelPdfBase64) setLabelPdf(labelPdfBase64);
      qc.invalidateQueries({ queryKey: ["admin-order", id] });
      qc.invalidateQueries({ queryKey: ["admin-orders"] });
      toast.success(`Etiqueta gerada! Rastreio: ${code}`);
      // Notifica cliente com o código de rastreio
      triggerShippingNotification({ data: id }).catch(console.error);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Erro ao gerar etiqueta"),
  });

  if (loading || !profile || isLoading) {
    return (
      <AdminLayout title="Pedido">
        <div className="flex items-center justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-neon" /></div>
      </AdminLayout>
    );
  }

  if (!order) {
    return (
      <AdminLayout title="Pedido não encontrado">
        <p className="text-muted-foreground">Este pedido não existe.</p>
      </AdminLayout>
    );
  }

  const paymentLabel = { pix: "Pix", credit_card: "Cartão de Crédito", boleto: "Boleto" };
  const payStatusLabel = { pending: "Pendente", paid: "Pago", failed: "Falhou", refunded: "Estornado", cancelled: "Cancelado" };
  const payStatusColor = { pending: "text-yellow-400", paid: "text-green-400", failed: "text-destructive", refunded: "text-blue-400", cancelled: "text-muted-foreground" };

  return (
    <AdminLayout title={`Pedido #${order.order_number}`}>
      <div className="mb-4">
        <Link to="/admin/pedidos" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Voltar
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          {/* Items */}
          <Card title="Itens do pedido" icon={Package}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b border-border">
                  <th className="pb-2">Produto</th>
                  <th className="pb-2">Qtd</th>
                  <th className="pb-2 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {order.order_items?.map((item) => (
                  <tr key={item.id}>
                    <td className="py-3 flex items-center gap-3">
                      {item.product_image && (
                        <img src={item.product_image} alt="" className="h-10 w-10 rounded-md object-cover flex-none" />
                      )}
                      <div>
                        <p className="font-medium">{item.product_name}</p>
                        <p className="text-xs text-muted-foreground">{item.size} · {formatBRL(item.unit_price)}/un</p>
                      </div>
                    </td>
                    <td className="py-3">{item.quantity}x</td>
                    <td className="py-3 text-right font-semibold">{formatBRL(item.total_price)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border">
                <tr><td colSpan={2} className="pt-3 text-muted-foreground text-xs">Subtotal</td><td className="pt-3 text-right">{formatBRL(order.subtotal)}</td></tr>
                <tr><td colSpan={2} className="text-muted-foreground text-xs">Frete</td><td className="text-right">{order.shipping_cost === 0 ? <span className="text-neon">Grátis</span> : formatBRL(order.shipping_cost)}</td></tr>
                <tr className="font-bold text-neon"><td colSpan={2} className="pt-2 text-base">Total</td><td className="pt-2 text-right text-base">{formatBRL(order.total)}</td></tr>
              </tfoot>
            </table>
          </Card>

          {/* Customer */}
          <Card title="Cliente" icon={User}>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <InfoRow label="Nome" value={order.customer_name} />
              <InfoRow label="E-mail" value={order.customer_email} />
              <InfoRow label="Telefone" value={order.customer_phone} />
              <InfoRow label="CPF" value={order.customer_cpf} />
            </dl>
          </Card>

          {/* Shipping */}
          <Card title="Endereço de entrega" icon={MapPin}>
            <address className="not-italic text-sm text-muted-foreground leading-6">
              {order.shipping_street}, {order.shipping_number}
              {order.shipping_complement && ` — ${order.shipping_complement}`}<br />
              {order.shipping_neighborhood} — {order.shipping_city}/{order.shipping_state}<br />
              CEP {order.shipping_cep}
            </address>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-5">
          {/* Payment */}
          <Card title="Pagamento" icon={CreditCard}>
            <dl className="space-y-2 text-sm">
              <InfoRow label="Método" value={paymentLabel[order.payment_method]} />
              <InfoRow label="Gateway" value={order.payment_gateway ?? "—"} />
              <InfoRow label="Status" value={
                <span className={payStatusColor[order.payment_status] ?? ""}>{payStatusLabel[order.payment_status]}</span>
              } />
              {order.payment_id && <InfoRow label="ID externo" value={<span className="font-mono text-xs">{order.payment_id}</span>} />}
            </dl>
          </Card>

          {/* Status update */}
          <Card title="Atualizar pedido" icon={Truck}>
            <div className="space-y-3">

              {/* ── Etiqueta Correios ──────────────────────────────────── */}
              <div className="rounded-md border border-dashed border-border bg-secondary/10 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package2 className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <p className="text-xs font-semibold leading-tight">Etiqueta Correios</p>
                      <p className="text-[10px] text-muted-foreground leading-tight mt-0.5">
                        Confira os dados antes de gerar a pré-postagem
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => labelMut.mutate()}
                    disabled={labelMut.isPending}
                    className="inline-flex flex-none items-center gap-1.5 rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-semibold transition-colors hover:border-neon hover:text-neon disabled:opacity-50"
                  >
                    {labelMut.isPending ? (
                      <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Gerando…</>
                    ) : (
                      <><Package2 className="h-3.5 w-3.5" /> Gerar Etiqueta</>
                    )}
                  </button>
                </div>

                {/* Conferência de serviço, peso, medidas, NF e Valor Declarado */}
                <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-2.5">
                  <div className="col-span-2">
                    <label className="mb-1 block text-[10px] text-muted-foreground">Serviço</label>
                    <select
                      value={lblService}
                      onChange={(e) => setLblService(e.target.value)}
                      className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                    >
                      {CORREIOS_SERVICES.map((s) => (
                        <option key={s.code} value={s.code}>{s.label} ({s.code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-muted-foreground">Peso (g)</label>
                    <input
                      type="number"
                      min={50}
                      value={lblWeight}
                      onChange={(e) => setLblWeight(Number(e.target.value))}
                      className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-muted-foreground">NF (opcional)</label>
                    <input
                      type="text"
                      placeholder="Nº ou chave NF"
                      value={lblNf}
                      onChange={(e) => setLblNf(e.target.value)}
                      className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                    />
                  </div>
                  <div className="col-span-2 grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="mb-1 block text-[10px] text-muted-foreground">Comp. (cm)</label>
                      <input
                        type="number"
                        min={16}
                        value={lblLength}
                        onChange={(e) => setLblLength(Number(e.target.value))}
                        className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-muted-foreground">Alt. (cm)</label>
                      <input
                        type="number"
                        min={2}
                        value={lblHeight}
                        onChange={(e) => setLblHeight(Number(e.target.value))}
                        className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-muted-foreground">Larg. (cm)</label>
                      <input
                        type="number"
                        min={11}
                        value={lblWidth}
                        onChange={(e) => setLblWidth(Number(e.target.value))}
                        className="h-8 w-full rounded border border-border bg-secondary/50 px-2 text-xs focus:border-neon focus:outline-none"
                      />
                    </div>
                  </div>
                  <label className="col-span-2 flex items-center gap-2 pt-1 text-xs cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={lblDeclaredValue}
                      onChange={(e) => setLblDeclaredValue(e.target.checked)}
                      className="h-3.5 w-3.5 accent-neon"
                    />
                    <span>
                      Incluir Valor Declarado ({formatBRL(order.total)})
                    </span>
                  </label>
                </div>

                {/* Ações após geração ou se já existir rastreio */}
                {(labelMut.isSuccess || order.tracking_code) && (
                  <div className="space-y-2 border-t border-border pt-2.5">
                    {labelMut.isSuccess && (
                      <p className="flex items-center gap-1.5 text-xs text-green-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Etiqueta gerada · pedido marcado como <strong>Enviado</strong>
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3">
                      {labelPdf && (
                        <a
                          href={labelPdf}
                          download={`etiqueta-${order.order_number}.pdf`}
                          className="inline-flex items-center gap-1.5 text-xs text-neon hover:underline"
                        >
                          <FileDown className="h-3.5 w-3.5" /> Baixar etiqueta PDF
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const totalQty = (order.order_items ?? []).reduce((s, i) => s + i.quantity, 0) || 1;
                          const w = window.open("", "_blank", "width=800,height=900");
                          if (!w) return;
                          w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"/><title>Declaração de Conteúdo — #${order.order_number}</title><style>body{font-family:Arial,sans-serif;font-size:12px;padding:24px;color:#111}h1{font-size:16px;text-align:center;margin-bottom:16px}table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid #333;padding:6px 8px;text-align:left}th{background:#f3f3f3}</style></head><body><h1>DECLARAÇÃO DE CONTEÚDO — CORREIOS</h1><table><tr><th colspan="2">REMETENTE</th><th colspan="2">DESTINATÁRIO</th></tr><tr><td colspan="2">${correiosCfg?.remetenteNome ?? "Tenda Sex"}<br/>CPF/CNPJ: ${correiosCfg?.remetenteCpfCnpj ?? "—"}<br/>${correiosCfg?.remetenteLogradouro ?? ""}, ${correiosCfg?.remetenteNumero ?? ""} - ${correiosCfg?.remetenteBairro ?? ""}<br/>${correiosCfg?.remetenteCidade ?? ""}/${correiosCfg?.remetenteUf ?? ""} · CEP ${correiosCfg?.remetenteCep ?? ""}</td><td colspan="2">${order.customer_name}<br/>CPF/CNPJ: ${order.customer_cpf ?? "—"}<br/>${order.shipping_street ?? ""}, ${order.shipping_number ?? ""} ${order.shipping_complement ?? ""}<br/>${order.shipping_neighborhood ?? ""} · ${order.shipping_city ?? ""}/${order.shipping_state ?? ""} · CEP ${order.shipping_cep ?? ""}</td></tr></table><table><tr><th>Item</th><th>Descrição</th><th>Qtd</th><th>Valor</th></tr><tr><td>1</td><td>Acessórios / Cosméticos (Pedido #${order.order_number})</td><td>${totalQty}</td><td>${formatBRL(order.total)}</td></tr><tr><td colspan="3"><strong>Peso total estimado:</strong> ${(lblWeight / 1000).toFixed(2)} kg</td><td><strong>Total: ${formatBRL(order.total)}</strong></td></tr></table><p style="margin-top:24px">Declaro que não me enquadro no conceito de contribuinte previsto no art. 4º da Lei Complementar nº 87/1996, responsabilizando-me pelas informações prestadas.</p><p style="margin-top:36px">________________________________________<br/>Assinatura do Remetente · ${new Date().toLocaleDateString("pt-BR")}</p><script>window.print();</script></body></html>`);
                          w.document.close();
                        }}
                        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        <Printer className="h-3.5 w-3.5" /> Declaração de Conteúdo
                      </button>
                      {(order.tracking_code || trackingCode) && (
                        <button
                          type="button"
                          onClick={async () => {
                            const code = order.tracking_code || trackingCode;
                            if (!window.confirm(`Cancelar a etiqueta ${code} nos Correios?`)) return;
                            try {
                              await cancelCorreiosLabel({ data: { orderId: order.id, trackingCode: code } });
                              setTrackingCode("");
                              setNewStatus("confirmed");
                              setLabelPdf("");
                              qc.invalidateQueries({ queryKey: ["admin-order", id] });
                              toast.success("Etiqueta cancelada nos Correios!");
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Erro ao cancelar etiqueta");
                            }
                          }}
                          className="inline-flex items-center gap-1.5 text-xs text-destructive hover:underline ml-auto"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Cancelar Etiqueta
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {labelMut.isError && (
                  <p className="mt-2 flex items-start gap-1.5 text-xs text-destructive">
                    <AlertCircle className="h-3.5 w-3.5 mt-0.5 flex-none" />
                    {labelMut.error instanceof Error
                      ? labelMut.error.message
                      : "Falha ao gerar etiqueta"}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  className="h-10 w-full rounded-md border border-border bg-secondary/50 px-3 text-sm focus:border-neon focus:outline-none"
                >
                  {statusOptions.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Código de rastreio</label>
                <input
                  value={trackingCode}
                  onChange={(e) => setTrackingCode(e.target.value)}
                  placeholder="BR123456789BR"
                  className="h-10 w-full rounded-md border border-border bg-secondary/50 px-3 text-sm font-mono focus:border-neon focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">Notas internas</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  className="w-full rounded-md border border-border bg-secondary/50 px-3 py-2 text-sm focus:border-neon focus:outline-none resize-none"
                />
              </div>
              <button
                onClick={() => updateMut.mutate()}
                disabled={updateMut.isPending}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-neon py-2.5 text-sm font-bold text-primary-foreground disabled:opacity-60 glow"
              >
                {updateMut.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Salvando…</> : "Salvar"}
              </button>
            </div>
          </Card>

          <div className="text-xs text-muted-foreground space-y-1">
            <p>Criado: {new Date(order.created_at).toLocaleString("pt-BR")}</p>
            <p>Atualizado: {new Date(order.updated_at).toLocaleString("pt-BR")}</p>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}

function Card({ title, icon: Icon, children }: { title: string; icon: typeof Package; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2">
        <Icon className="h-4 w-4 text-neon" />
        <h3 className="font-display font-semibold text-sm">{title}</h3>
      </div>
      {children}
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xs font-medium">{value ?? "—"}</dd>
    </>
  );
}
