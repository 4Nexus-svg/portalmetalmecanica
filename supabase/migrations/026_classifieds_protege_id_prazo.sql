-- Complementa a 025 (revisão de segurança de 2026-12-26):
--  * id e created_at também são do servidor: o dono escolhia o id (podendo
--    reaproveitar o de um anúncio pago excluído, que é o external_reference do
--    pagamento) e forjava created_at para subir na ordenação da vitrine.
--  * Anúncio 'active' sem prazo nunca expirava. Acontecia, por exemplo, quando o
--    painel aprovava um destaque 'pending' (expires_at NULL). Vale para todos os
--    papéis, inclusive service_role e admin: ativo sem prazo ganha 15 dias.

CREATE OR REPLACE FUNCTION public.classifieds_protege_campos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- regra para todos: ativo sempre tem prazo
  IF NEW.status = 'active' AND NEW.expires_at IS NULL THEN
    NEW.expires_at := now() + interval '15 days';
  END IF;

  -- service_role (painel, webhooks) e superusuário passam direto
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.id := nextval('public.classifieds_id_seq');
    NEW.created_at := now();
    IF NEW.status IS DISTINCT FROM 'active' THEN
      NEW.status := 'pending';
      NEW.expires_at := NULL;
    ELSE
      NEW.expires_at := now() + interval '15 days';
    END IF;
    NEW.payment_intent_id := NULL;
  ELSE
    NEW.id := OLD.id;
    NEW.created_at := OLD.created_at;
    NEW.status := OLD.status;
    NEW.expires_at := OLD.expires_at;
    NEW.payment_intent_id := OLD.payment_intent_id;
    NEW.user_id := OLD.user_id;
  END IF;
  RETURN NEW;
END;
$$;

-- legado: ativos que ficaram sem prazo antes desta regra
UPDATE public.classifieds
   SET expires_at = now() + interval '15 days'
 WHERE status = 'active' AND expires_at IS NULL;
