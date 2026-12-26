-- O dono do anúncio grava direto pela API (RLS classifieds_insert/update), e
-- até aqui podia mandar qualquer coluna: reativar anúncio REJEITADO pela
-- moderação, esticar expires_at sem limite, criar "destaque" (30 dias) já
-- ativo sem pagar, ou forjar payment_intent_id.
-- Regra: para usuário comum, status/prazo/pagamento só mudam pelo servidor
-- (service_role: painel e webhook) ou por admin.
--   INSERT: grátis = 'active' por 15 dias; destaque = 'pending' (o prazo de
--           30 dias é gravado pelo webhook quando o pagamento é aprovado).
--   UPDATE: status, expires_at, payment_intent_id e user_id ficam como estão.

CREATE OR REPLACE FUNCTION public.classifieds_protege_campos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- service_role (painel, webhooks) e superusuário passam direto
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'active' THEN
      NEW.status := 'pending';
      NEW.expires_at := NULL;
    ELSE
      NEW.expires_at := now() + interval '15 days';
    END IF;
    NEW.payment_intent_id := NULL;
  ELSE
    NEW.status := OLD.status;
    NEW.expires_at := OLD.expires_at;
    NEW.payment_intent_id := OLD.payment_intent_id;
    NEW.user_id := OLD.user_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS classifieds_protege_campos ON public.classifieds;
CREATE TRIGGER classifieds_protege_campos
  BEFORE INSERT OR UPDATE ON public.classifieds
  FOR EACH ROW EXECUTE FUNCTION public.classifieds_protege_campos();
