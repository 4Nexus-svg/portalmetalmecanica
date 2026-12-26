import { NextResponse } from 'next/server';

// Healthcheck do container (Coolify/Traefik). Sem acesso a banco de propósito:
// serve só para saber se o processo Node está de pé.
export const dynamic = 'force-dynamic';

export function GET() {
  return NextResponse.json({ ok: true });
}
