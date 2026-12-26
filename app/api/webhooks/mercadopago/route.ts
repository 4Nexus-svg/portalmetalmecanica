import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { payment } from "@/lib/mercadopago";
import { createServiceClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const body = await req.json();
  if (body.type !== "payment") return NextResponse.json({ received: true });

  const paymentId = body.data?.id;
  if (!paymentId) return NextResponse.json({ error: "Missing ID" }, { status: 400 });

  const paymentData = await payment.get({ id: paymentId });
  if (paymentData.status !== "approved") return NextResponse.json({ received: true });

  const classifiedId = paymentData.external_reference;
  if (!classifiedId) return NextResponse.json({ received: true });

  const supabase = await createServiceClient();
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30);

  // Só ativa anúncio que está aguardando pagamento: reenviar o mesmo evento
  // (replay) não pode reativar anúncio rejeitado/expirado nem renovar o prazo.
  // TODO ao ativar o Mercado Pago: validar o header x-signature (HMAC com o
  // segredo do webhook) antes de processar.
  const { data: ativados } = await (supabase.from("classifieds") as any).update({
    status: "active",
    expires_at: expiresAt.toISOString(),
    payment_intent_id: String(paymentId),
  }).eq("id", Number(classifiedId)).eq("status", "pending").select("id");

  // anúncio pago entra no ar já, sem esperar o cache da vitrine vencer
  if (ativados?.length) revalidatePath("/classificados", "layout");

  return NextResponse.json({ received: true });
}
