// Copia os arquivos dos buckets do Supabase cloud para o self-hosted.
// Uso (Node 22):
//   CLOUD_URL=https://XXXX.supabase.co CLOUD_SERVICE_KEY=... \
//   NEW_URL=https://supabase.SEU-DOMINIO.com.br NEW_SERVICE_KEY=... \
//   node scripts/migrar-coolify/03-copiar-storage.mjs [painel classifieds]
//
// Upload é feito com https.request cru (e confere o tamanho depois) porque o
// SDK/fetch já corrompeu imagens neste projeto (ver lib/noticias/image-sourcer.ts).
// Idempotente: pula o que já existe no destino com o mesmo tamanho.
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
    const req = https.request(
      {
        hostname: u.hostname, port: u.port || 443,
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

let ok = 0, pulados = 0, falhas = 0;
for (const bucket of buckets) {
  console.log(`== bucket ${bucket}`);
  for await (const { caminho, tipo } of listar(bucket)) {
    try {
      const res = await fetch(`${CLOUD_URL}/storage/v1/object/public/${bucket}/${enc(caminho)}`);
      if (!res.ok) throw new Error(`download HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if ((await tamanhoNoDestino(bucket, caminho)) === buf.length) { pulados++; continue; }
      await upload(bucket, caminho, buf, tipo);
      const depois = await tamanhoNoDestino(bucket, caminho);
      if (depois !== buf.length) throw new Error(`tamanho divergente: origem ${buf.length}, destino ${depois}`);
      ok++;
      if (ok % 50 === 0) console.log(`   ${ok} copiados...`);
    } catch (e) {
      falhas++;
      console.error(`FALHA ${bucket}/${caminho}: ${e.message}`);
    }
  }
}
console.log(`\nconcluído: ${ok} copiados, ${pulados} já existiam, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
