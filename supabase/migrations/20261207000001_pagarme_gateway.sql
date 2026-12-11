-- Adiciona 'pagarme' à constraint de payment_gateway na tabela orders
ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_payment_gateway_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_payment_gateway_check
  CHECK (payment_gateway IN ('mercadopago', 'stripe', 'pagseguro', 'pagarme'));
