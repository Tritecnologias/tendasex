-- Adiciona peso em gramas nos produtos (importado do Magento para cálculo de frete nos Correios)
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS weight_grams integer;
