# Migração Vercel + Supabase cloud → VPS com Coolify

Objetivo: parar de pagar Vercel Pro e Supabase, rodando tudo no VPS
**77.216.162.208** sob o Coolify. O app continua o mesmo Next.js e o Supabase
vira self-hosted. Quase não há mudança de código.

```
Cloudflare DNS
  ├─ www.portalmetalmecanica.com.br  ─┐
  ├─ portalmetalmecanica.com.br      ─┼─► VPS 77.216.162.208 ─► Traefik (Coolify, SSL Let's Encrypt)
  └─ supabase.portalmetalmecanica.com.br ┘        ├─► app Next.js (Dockerfile deste repo, porta 3000)
                                                  └─► Supabase self-hosted (gateway Envoy :8000 → Auth, REST, Storage, Studio)
Agendadores externos (continuam iguais): cron-job.org + GitHub Actions → https://www.../api/cron/*
```

## O que já foi preparado no repositório (branch `migracao-coolify`)

| Arquivo | Para quê |
|---|---|
| `Dockerfile` | Build multi-stage com `output: "standalone"`, Node 22, usuário sem root, healthcheck |
| `.dockerignore` | Deixa fora screenshots, docs, `.env*` e scripts |
| `next.config.ts` | `output: "standalone"` |
| `app/api/health/route.ts` | Healthcheck usado pelo Docker e pelo Coolify |
| `app/api/cron/*` | **Segurança:** removido o aceite de `x-vercel-cron: 1`, que fora da Vercel qualquer um forja. Agora só vale `?secret=CRON_SECRET` |
| `deploy/env.coolify.example` | Lista de variáveis do app, com marcação das que são de build |
| `deploy/backup-supabase.sh` | Backup diário de Postgres e Storage no host |
| `scripts/migrar-coolify/01..04` | Dump do cloud, restore no self-hosted, cópia do Storage e reescrita de URLs |

Validado localmente: `next build` standalone, `/api/health` 200, home 200 e
cron com header forjado 401. **Não validado:** `docker build` (o Docker
Desktop não estava ativo). O primeiro build no Coolify faz essa validação.

`@vercel/functions` (`waitUntil`) pode ficar: fora da Vercel ele não faz nada
e a promise continua rodando, já que o processo Node é persistente.

## Estado real do VPS (levantado em 2026-12-25)
- Ubuntu 24.04, 8 vCPU, 23 GB RAM (~7 GB livres), 145 GB de disco (102 GB livres), swap de 4 GB já criado.
- **Coolify 4.7.13 já instalado**, com painel em `https://painel.montanhas-es.com.br`. Os passos 0 e 1 abaixo já estão feitos.
- **Servidor compartilhado:** ~22 sites WordPress, o app `gostartech` e um Supabase que é **do gostartech.com**
  (`supabase.gostartech.com`). **Não reaproveitar:** o portal ganha um serviço Supabase próprio, num projeto `portal-metalmecanica` no Coolify.
- GitHub App já cadastrada no Coolify: `4nexusmontanhases` (conta 4Nexus-svg).
- **Criado em 2026-12-25 (via API do Coolify):** projeto `portal-metalmecanica`
  (`ni9xctmkoshdv1ed4ktqsmvm`) com o serviço `supabase-portal`
  (`znxodxss0cro803vaxs2q2di`). Domínio `https://supabase.portalmetalmecanica.com.br`,
  `GOTRUE_SITE_URL`, redirects e SMTP host já configurados. Falta a senha de app
  do Gmail (`SMTP_USER`/`SMTP_PASS`). As chaves (anon/service) estão nas variáveis do serviço.
- API do Coolify: o painel fica atrás do Cloudflare Access, então use a API por
  dentro do VPS (`http://localhost:8000/api/v1`). O helper `/root/capi` lê o token de `/root/.coolify-token`.
- Para economizar RAM no Supabase novo, pode-se parar `supabase-analytics` (Logflare, ~700 MB) e `supabase-vector`, que o portal não usa.

---

## Passo a passo

### 0. Pré-requisitos do VPS
- Ubuntu 22.04/24.04, **mínimo 4 GB de RAM** (recomendado 8 GB; só o Supabase usa ~2–3 GB), 2+ vCPU, 40 GB+ de disco.
- Portas 22, 80, 443 e 8000 abertas (8000 só durante a instalação do Coolify; depois feche).
- Swap de 2–4 GB, porque o `next build` consome bastante memória:
  ```bash
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  ```

### 1. Instalar o Coolify
```bash
ssh root@77.216.162.208
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | bash
```
Acesse `http://77.216.162.208:8000` e crie o admin. Depois, em *Settings*,
defina um domínio para o painel (ex.: `coolify.portalmetalmecanica.com.br`)
e feche a porta 8000 no firewall.

### 2. DNS (Cloudflare) — criar só os subdomínios novos agora
**Neste VPS a nuvem tem que ser LARANJA (Proxied).** O firewall do servidor
(chains `CF-ONLY` e `PAINEL-FW` do iptables, também em `DOCKER-USER`) só aceita
conexões nas portas 80 e 443 vindas de IPs da Cloudflare (ipsets `cf4`/`cf6`).
Com nuvem cinza, o Let's Encrypt toma "Timeout during connect" e o site não
abre. Não mexa nesse firewall: ele protege todos os sites do servidor.

| Tipo | Nome | Valor | Proxy |
|---|---|---|---|
| A | `supabase` | 77.216.162.208 | **Proxied (laranja)** |
| A | `novo` (homologação do app) | 77.216.162.208 | **Proxied (laranja)** |

- Em *SSL/TLS → Overview*, use o modo **Full (strict)**. Com "Flexible", entra em loop de redirect.
- Se o certificado falhou antes de o DNS existir, o Traefik espera para tentar
  de novo. Para forçar, reinicie **só** o container do serviço
  (`docker restart supabase-envoy-<uuid>`), nunca o `coolify-proxy`, que atende todos os sites.
- Feito em 2026-12-25: os dois registros estão laranja e os certificados foram emitidos.

Não mexa em `@` e `www` ainda, que continuam na Vercel até a virada (passo 9).
Baixe o TTL deles para 300 s já agora.

### 3. Subir o Supabase self-hosted
Coolify → *Projects* → novo projeto `portal` → *+ New Resource* → *Services* → **Supabase**.
- Domínio do serviço **supabase-envoy** (gateway; variável `SERVICE_URL_SUPABASEENVOY_8000`): `https://supabase.portalmetalmecanica.com.br:8000`
  (o `:8000` informa ao Traefik a porta interna; o acesso público fica em 443).
- Em *Environment Variables* do serviço, ajuste:
  - `SITE_URL=https://www.portalmetalmecanica.com.br`
  - `ADDITIONAL_REDIRECT_URLS=https://www.portalmetalmecanica.com.br/**,https://portalmetalmecanica.com.br/**,https://novo.portalmetalmecanica.com.br/**`
  - SMTP (Gmail, o mesmo de hoje): `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`,
    `SMTP_USER=portalmetalmecanica@gmail.com`, `SMTP_PASS=<senha de app>`,
    `SMTP_ADMIN_EMAIL=contato@portalmetalmecanica.com.br`, `SMTP_SENDER_NAME=Portal Metalmecânica`
  - `ENABLE_EMAIL_AUTOCONFIRM=false`, `DISABLE_SIGNUP=false`
- **Opcional, recomendado:** para que ninguém precise logar de novo, copie o
  **JWT Secret** do Supabase cloud (*Settings → API → JWT Settings*) para
  `SERVICE_PASSWORD_JWT` e use a anon/service key do cloud em
  `SERVICE_SUPABASEANON_KEY`/`SERVICE_SUPABASESERVICE_KEY`. Se preferir chaves
  novas, os usuários só fazem login de novo (as senhas continuam valendo).
- Deploy. Anote `ANON_KEY`, `SERVICE_ROLE_KEY` e a senha do Postgres (`SERVICE_PASSWORD_POSTGRES`).
- Teste: `curl https://supabase.portalmetalmecanica.com.br/auth/v1/health -H "apikey: <ANON_KEY>"` → 200.
- Studio: abre pela URL do gateway, com login `SERVICE_USER_ADMIN` / `SERVICE_PASSWORD_ADMIN` (gerados pelo Coolify).

> Os templates de e-mail (magic link, recuperar senha, convite) do cloud **não
> migram sozinhos**. No self-hosted, o GoTrue lê cada template de uma **URL**
> (`MAILER_TEMPLATES_MAGIC_LINK`, `MAILER_TEMPLATES_RECOVERY`, `MAILER_TEMPLATES_INVITE`; assuntos em
> `MAILER_SUBJECTS_*`, se o template expuser). Copie o HTML de *Auth → Email Templates* do cloud,
> publique em `public/email-templates/*.html` do app e aponte as variáveis para
> essas URLs. Ou aceite os padrões em inglês.

### 4. Migrar os dados
Rode de uma máquina com `psql`/`pg_dump` 15+ (o próprio VPS serve:
`apt install postgresql-client-17`).

O Postgres do Supabase no Coolify não fica exposto. Faça um túnel SSH até a
porta do container `supabase-db`, ou rode os scripts dentro do VPS com
`docker exec`.

```bash
# 4.1 Congelar escrita no cloud: desligue os jobs do cron-job.org e do GitHub Actions
#     e avise a equipe para não publicar no painel durante a janela.

# 4.2 Dump: schema public EXATO de produção, dados, usuários do Auth, trigger em
#     auth.users, buckets e policies do Storage. Grava em ~/portal-dump (chmod 700).
#     Rode no VPS com o cliente do Postgres 17 (o cloud aceita conexões externas):
CLOUD_DB_URL='postgresql://postgres:SENHA@db.XXXX.supabase.co:5432/postgres' \
  ./scripts/migrar-coolify/01-dump-cloud.sh

# 4.3 Restore no Supabase do portal (APAGA e recria o public do destino)
DB_CONTAINER=supabase-db-znxodxss0cro803vaxs2q2di DUMP=/root/portal-dump \
  ./scripts/migrar-coolify/02-restore-selfhosted.sh

# 4.4 Arquivos do Storage (buckets painel e classifieds), com verificação de tamanho
CLOUD_URL=https://XXXX.supabase.co CLOUD_SERVICE_KEY=... \
NEW_URL=https://supabase.portalmetalmecanica.com.br NEW_SERVICE_KEY=... \
  node scripts/migrar-coolify/03-copiar-storage.mjs

# 4.5 Trocar as URLs de imagem gravadas no banco (posts, banners, HTML...)
docker exec -i supabase-db-znxodxss0cro803vaxs2q2di psql -U supabase_admin -d postgres -v old='XXXX.supabase.co' -v new='supabase.portalmetalmecanica.com.br' \
  < scripts/migrar-coolify/04-reescrever-urls.sql
```

**Atenção (egress):** o projeto cloud já foi restringido por *Cached Egress*
(402, nov/2026). O `pg_dump` usa a conexão Postgres direta e normalmente
passa. Já o download do Storage (4.4) é egress HTTP e pode ser bloqueado. Se
der 402, há duas saídas: liberar o projeto por um ciclo (pagar o excedente uma
vez) ou baixar os objetos via S3 do Supabase (*Storage → S3 Connection*) com
`rclone`.

**Por que o schema vem do dump e não das migrations:** em 2026-12-25 as
migrations do repositório falharam no banco novo. Produção tem tabelas criadas
à mão, sem migration: `licitacoes_pncp` e `indicadores_comex`, além de
`instagram_social_publications`, cuja migration ficou na branch do WordPress.
Copiar o schema exato de produção garante que nada fique para trás. Se quiser
o repositório em dia, gere migrations dessas tabelas a partir de
`~/portal-dump/public-schema.sql`.

### 5. Subir o app
Coolify → projeto `portal` → *+ New Resource* → *Public/Private Repository (GitHub App)*
→ `4Nexus-svg/portalmetalmecanica`, branch `main` (depois do merge), **Build Pack: Dockerfile**.
- Porta: `3000`. Domínios: inicialmente `https://novo.portalmetalmecanica.com.br`.
- Variáveis: copie de `deploy/env.coolify.example`, marcando as `NEXT_PUBLIC_*`
  como **Build Variable**. Elas são embutidas no JS do navegador, e trocar
  qualquer uma exige rebuild.
- Healthcheck: path `/api/health`.
- *Auto Deploy* com push no `main` (GitHub App do Coolify). Isso substitui o
  deploy automático da Vercel.
  O painel `painel.montanhas-es.com.br` fica atrás do Cloudflare Access, que
  barrava os webhooks do GitHub. Desde 2026-12-26 existe uma aplicação Access
  separada, "Coolify webhooks" (`painel.montanhas-es.com.br/webhooks`), com
  policy **Bypass / Everyone**. O Coolify valida a assinatura de cada evento.
- O build **precisa alcançar o Supabase**, porque o `next build` prerenderiza
  páginas consultando o banco. Por isso o passo 3 vem antes.

### 6. Homologar em `novo.portalmetalmecanica.com.br`
- [ ] Home, notícia, classificados, eventos, colunistas, vagas, busca, indicadores, `/mercado/*`
- [ ] Imagens antigas carregando do novo host (DevTools → nenhuma URL `*.supabase.co`)
- [ ] Login com senha, magic link, recuperar senha (chega e-mail? o link volta para o domínio certo?)
- [ ] Painel: criar notícia com upload de imagem e conferir se a imagem abre sem corromper
- [ ] Cron manual: `curl "https://novo.../api/cron/buscar-noticias?secret=$CRON_SECRET"` → notícia nova com imagem
- [ ] `/api/cron/whatsapp-digest` com `Authorization: Bearer`

### 7. Agendamentos
Não muda nada: cron-job.org e GitHub Actions chamam o domínio público, e depois
da virada do DNS passam a bater no VPS. Só confirme que o `CRON_SECRET` do app
no Coolify é o mesmo dos dois agendadores (ver memória "CRON_SECRET em 3 lugares").
Opcional no futuro: trocar o cron-job.org pelas *Scheduled Tasks* do Coolify.

### 8. Backups (obrigatório antes da virada)
**Instalado em 2026-12-25:** `/opt/portal/backup-supabase.sh`, agendado em
`/etc/cron.d/portal-backup` (todo dia às 03:15) com
`SERVICE_UUID=znxodxss0cro803vaxs2q2di`. Grava em `/var/backups/portal`
(chmod 700, 14 dias de retenção, cerca de 200 MB por dia). O primeiro backup
manual funcionou.

> O `SERVICE_UUID` é obrigatório: o VPS tem outro Supabase (gostartech), e um
> filtro genérico por nome de container poderia copiar o banco errado.

**Pendente:** mandar `/var/backups/portal` para fora do VPS, **criptografado**
(rclone crypt para Backblaze B2, Cloudflare R2 ou Google Drive). Sem cópia
externa, perder o VPS significa perder o portal. Teste uma restauração ao
menos uma vez.

### 9. Virada (janela curta, ~15 min)
1. Congele a escrita de novo e rode **4.2 → 4.5 outra vez** (dados frescos; o script de Storage pula o que já existe).
2. No Coolify, troque o domínio do app para `https://www.portalmetalmecanica.com.br,https://portalmetalmecanica.com.br` e redeploy.
3. Cloudflare: `@` e `www` → A `77.216.162.208` com **nuvem laranja** (obrigatório por causa do firewall `CF-ONLY`), removendo os registros da Vercel.
4. Aguarde o SSL do Let's Encrypt (1–2 min) e repita o checklist do passo 6 no domínio real.
5. **CRON_SECRET novo** (decisão de 2026-12-25: o valor atual não pode ser
   lido da Vercel nem do GitHub). Gere com `openssl rand -hex 32` e atualize
   **ao mesmo tempo** os três lugares:
   - Coolify: variável `CRON_SECRET` do `portal-app`, seguida de redeploy;
   - GitHub Actions: `gh secret set CRON_SECRET -R 4Nexus-svg/portalmetalmecanica`;
   - cron-job.org: troque o `?secret=` na URL de cada job.

   O valor em uso na homologação é provisório (`/root/.portal-cron-secret-homolog` no VPS).
6. Reative os agendadores (cron-job.org / GitHub Actions).
7. Webhooks: as URLs (`/api/webhooks/stripe`, `/api/webhooks/mercadopago`) não
   mudam. Confira em Stripe e Mercado Pago se os próximos eventos chegam com 200.

**Rollback:** reverta os registros DNS para a Vercel. O cloud continua intacto
até você apagá-lo. Só que o que for escrito no VPS depois da virada não volta
sozinho para o cloud.

### 10. Desligar o que é pago (só depois de ~1 semana estável)
- Vercel: rebaixar de Pro para Hobby ou apagar o projeto (`4nexus-projects1`).
- Supabase: baixar o `~/portal-dump/cloud-completo.dump` final, guardar fora e pausar ou excluir o projeto.

---

## O que muda no dia a dia
- **Deploy:** push no `main` → Coolify builda e publica (como era na Vercel). Logs no painel do Coolify.
- **Otimização de imagem do `next/image`:** agora roda no VPS (sharp). Sem
  custo extra, mas usa CPU. A Cloudflare (laranja) já faz cache de
  `/_next/image` e do Storage, o que alivia o VPS.
- **Limites da Cloudflare (plano Free):** upload de até 100 MB por requisição,
  e respostas que demoram mais de 100 s caem com 524. Os crons já respondem na
  hora e continuam em segundo plano, então não são afetados.
- **Você vira o responsável** por atualizações de segurança do Ubuntu
  (`unattended-upgrades`), do Coolify (botão no painel) e do Supabase (redeploy
  do serviço) e pelos backups.
- **Instagram (`scripts/instagram/dispatcher.js`):** não roda dentro do
  container do app, que não tem navegador. Se for agendar, faça no host do VPS
  com Chromium instalado, ou num container próprio.
