// Copia os arquivos dos buckets do Supabase cloud para o self-hosted.
// Uso (Node 22):
//   CLOUD_URL=https://XXXX.supabase.co CLOUD_SERVICE_KEY=... \
//   NEW_URL=https://supabase.SEU-DOMINIO.com.br NEW_SERVICE_KEY=... \
//   node scripts/migrar-coolify/03-copiar-storage.mjs [painel classifieds]
//
// Upload é feito com https.request cru (e confere o tamanho depois) porque o
// SDK/fetch já corrompeu imagens neste projeto (ver lib/noticias/image-sourcer.ts).
// Idempotente: pula o que já existe no destino com o mesmo tamanho.
import http from 'node:http';
import https from 'node:https';
import { createClient } from '@supabase/supabase-js';

const { CLOUD_URL, CLOUD_SERVICE_KEY, NEW_URL, NEW_SERVICE_KEY } = process.env;
for (const [k, v] of Object.entries({ CLOUD_URL, CLOUD_SERVICE_KEY, NEW_URL, NEW_SERVICE_KEY })) {
  if (!v) { console.error(`falta ${k}`); process.exit(1); }
}
const buckets = process.argv.slice(2).length ? process.argv.slice(2) : ['painel', 'classifieds'];
const cloud = createClient(CLOUD_URL, CLOUD_SERVICE_KEY);

async function* listar(bucket, prefix = '') {
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await cloud.storage.from(bucket).list(prefix, { limit: 100, offset });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    if (!data.length) return;
    for (const item of data) {
      const caminho = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) yield* listar(bucket, caminho); // pasta
      else yield { caminho, tipo: item.metadata?.mimetype ?? 'application/octet-stream' };
    }
    if (data.length < 100) return;
  }
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

function upload(bucket, caminho, buffer, tipo) {
  return new Promise((resolve, reject) => {
    const u = new URL(NEW_URL);
    // http:// permite falar direto com o gateway na rede interna do Docker, sem
    // passar pela Cloudflare (que cacheia 404 de imagem e quebra a verificação).
    const cliente = u.protocol === 'http:' ? http : https;
    const req = cliente.request(
      {
        hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: `/storage/v1/object/${bucket}/${enc(caminho)}`, method: 'POST',
        headers: {
          Authorization: `Bearer ${NEW_SERVICE_KEY}`, 'Content-Type': tipo,
          'Content-Length': buffer.length, 'Cache-Control': 'max-age=31536000', 'x-upsert': 'true',
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => (res.statusCode < 300 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`))));
      },
    );
    req.on('error', reject);
    req.end(buffer);
  });
}

async function tamanhoNoDestino(bucket, caminho) {
  const r = await fetch(`${NEW_URL}/storage/v1/object/public/${bucket}/${enc(caminho)}`, { method: 'HEAD' });
  return r.ok ? Number(r.headers.get('content-length')) : -1;
}

// Cópias em paralelo (o gargalo é a latência até o cloud, não a banda).
const CONCORRENCIA = Number(process.env.CONCORRENCIA ?? 8);

async function copiar(bucket, caminho, tipo) {
  const res = await fetch(`${CLOUD_URL}/storage/v1/object/public/${bucket}/${enc(caminho)}`);
  if (!res.ok) throw new Error(`download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if ((await tamanhoNoDestino(bucket, caminho)) === buf.length) return 'pulado';
  await upload(bucket, caminho, buf, tipo);
  const depois = await tamanhoNoDestino(bucket, caminho);
  if (depois !== buf.length) throw new Error(`tamanho divergente: origem ${buf.length}, destino ${depois}`);
  return 'ok';
}

let ok = 0, pulados = 0, falhas = 0;
for (const bucket of buckets) {
  const fila = [];
  for await (const item of listar(bucket)) fila.push(item);
  console.log(`== bucket ${bucket}: ${fila.length} arquivos`);
  let i = 0;
  await Promise.all(Array.from({ length: CONCORRENCIA }, async () => {
    while (i < fila.length) {
      const { caminho, tipo } = fila[i++];
      try {
        (await copiar(bucket, caminho, tipo)) === 'ok' ? ok++ : pulados++;
        if ((ok + pulados) % 100 === 0) console.log(`   ${ok} copiados, ${pulados} já existiam...`);
      } catch (e) {
        falhas++;
        console.error(`FALHA ${bucket}/${caminho}: ${e.message}`);
      }
    }
  }));
}
console.log(`\nconcluído: ${ok} copiados, ${pulados} já existiam, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
