-- Adiciona estoque por variação (cor/tamanho) para produtos configuráveis do Magento
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS variant_stocks jsonb;
