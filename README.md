# 💖 Nosso Amor — v2

Site romântico do casal, instalável no celular (PWA): contadores ao vivo, galeria com **upload múltiplo**,
mural de recadinhos com moderação, agenda de datas especiais, página Surpresa e **notificações push**.

**Stack:** TypeScript · HTML · CSS · Vite (multi-página, sem framework) · Node/Express · Supabase (Postgres) · Cloudinary · Web Push.

---

## Arquitetura

```
Navegador (Vite build)                Servidor Node (Express)                 Serviços
┌──────────────────────┐  /api (cookie ┌──────────────────────────┐ service_role ┌───────────┐
│ HTML + CSS + TS      │──HttpOnly)──▶ │ auth · perfis · validação│────────────▶ │ Supabase  │
│ Service worker (PWA) │               │ rate limit · CSP · CSRF  │              └───────────┘
│ Web Workers (compr.) │               │ assinatura de upload     │ api_secret   ┌───────────┐
└─────────┬────────────┘               │ push (VAPID) · agendador │────────────▶ │Cloudinary │
          │  upload direto, ASSINADO   └──────────────────────────┘              └───────────┘
          └──────────────────────────────────────────────────────────────────────────▲
```

- **Nenhuma chave no front-end.** O navegador só conversa com `/api`. As chaves do Supabase (service_role),
  do Cloudinary (api_secret) e a VAPID privada ficam apenas nas variáveis de ambiente do servidor.
- As fotos sobem **direto do aparelho para o Cloudinary** (rápido, sem passar pelo servidor) usando uma
  **assinatura temporária** emitida pelo servidor. Depois, o servidor **verifica a assinatura da resposta**
  do Cloudinary antes de registrar a foto, então ninguém consegue cadastrar URLs arbitrárias.

## Perfis de segurança

| Perfil | Como entra | Pode |
|---|---|---|
| `guest` (visitante) | sem login | ver o site (se `SITE_PRIVATE=false`) e enviar recadinhos que **ficam pendentes** (máx. 5/hora) |
| `partner` (o amor) | senha do amor | recadinhos publicados na hora, **enviar fotos**, receber notificações |
| `admin` | senha de admin | tudo: configurações, moderação, exclusões, agenda, enviar notificações, backup |

Com `SITE_PRIVATE=true`, nada aparece sem login.

Outras proteções:
- Sessão em cookie **HttpOnly + SameSite=Strict** (+ `Secure` em HTTPS) assinado com HMAC. Trocar a senha de um perfil invalida na hora todas as sessões dele.
- Senhas guardadas só como hash **scrypt**.
- CSRF bloqueado por verificação de `Origin`/`Sec-Fetch-Site`.
- **CSP** estrita, HSTS, `X-Frame-Options: DENY` e `Permissions-Policy`.
- Rate limit no login (10 erros a cada 15 min), na API e nos uploads.
- Toda entrada é validada com zod, e nenhum conteúdo do usuário entra via `innerHTML` (anti-XSS).
- **RLS** do Supabase fechado para `anon`/`authenticated` (veja `supabase/schema.sql`).

---

## Configuração (primeira vez)

Requisitos: **Node 20.12+**.

```bash
npm install
cp .env.example .env      # no Windows: copy .env.example .env
npm run setup             # gera segredos + chaves VAPID e pede as senhas (salva só o hash)
```

### 1. Supabase
1. Crie um projeto em <https://supabase.com>.
2. **SQL Editor → New query →** cole `supabase/schema.sql` → **Run**. O script é idempotente e também migra o banco da v1, removendo as políticas antigas que deixavam qualquer pessoa apagar dados.
3. **Settings → API**: copie a *Project URL* para `SUPABASE_URL` e a **service_role** key para `SUPABASE_SERVICE_ROLE_KEY`.

### 2. Cloudinary
1. **Dashboard → API Keys**: preencha `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `CLOUDINARY_API_SECRET`.
2. Se existir o upload preset **unsigned** da versão antiga (`site-romantico-unsigned`), **apague-o**
   (*Settings → Upload → Upload presets*). Ele permitia que qualquer pessoa enviasse arquivos para a sua conta.

### 3. Rodar
```bash
npm run dev       # http://localhost:3000 (API + Vite com HMR na mesma porta)
```

Para testar no celular na mesma rede Wi-Fi, use `http://IP-DO-PC:3000` e ajuste `APP_URL` para esse endereço.
Push e instalação exigem HTTPS fora do `localhost`; use o deploy para testar essas duas partes.

---

## Produção / deploy

O site agora tem um servidor, então **não roda mais no GitHub Pages**: hospedagem estática não guarda segredos.

### Vercel (recomendado)

Já está configurado (`vercel.json` + `scripts/build-vercel.ts`):

- As páginas são servidas pela CDN da Vercel, com os mesmos headers de segurança (CSP etc.).
- A API Express roda como uma *serverless function* empacotada num único arquivo.
- As fotos sobem direto para o Cloudinary, então o limite de 4,5 MB por requisição da Vercel não atrapalha.
- Os lembretes automáticos usam o **Vercel Cron**: todo dia às 12:00 UTC (9h de Brasília) é chamado `/api/cron/daily`. No plano Hobby, a Vercel executa em algum momento dentro dessa hora.

Passo a passo:
1. Envie o projeto para o GitHub. O `.env` não vai junto, porque está no `.gitignore`.
2. Na Vercel: **Add New → Project → importe o repositório**. O preset já vem como "Other" pelo `vercel.json`, não precisa mudar.
3. **Environment Variables**: cole o conteúdo do seu `.env` (a Vercel aceita colar o arquivo inteiro) e ajuste:
   - `APP_URL=https://SEU-PROJETO.vercel.app` (ou o seu domínio)
   - `TRUST_PROXY=1`
   - `VAPID_SUBJECT=mailto:seu-email@...`
   - `CRON_SECRET` **precisa** estar preenchido: a Vercel envia esse valor automaticamente ao chamar o cron.
4. **Deploy**. Se a URL final for diferente do `APP_URL`, corrija a variável e faça **Redeploy**. Mudanças em variáveis só valem após um novo deploy.
5. Confira em **Settings → Cron Jobs** se `/api/cron/daily` aparece.

Para testar o build da Vercel localmente: `npm run build:vercel`, que gera `.vercel/output`.

> Observação: na Vercel cada instância da função tem memória própria, então os limites de tentativas (rate limit) valem por instância. Mesmo assim, a senha continua protegida pelo hash scrypt, que é lento por natureza.

### Outras hospedagens (Render, Railway, Fly.io, VPS)

```bash
npm ci
npm run build     # gera dist/public (site) + dist/server.js
npm start         # node dist/server.js
```

Exemplo no **Render** (Web Service):
- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Variáveis: as mesmas do `.env`, com `APP_URL=https://seu-dominio` e `TRUST_PROXY=1`.

**Lembretes automáticos em planos que "dormem":** crie um cron externo (por exemplo, cron-job.org) a cada 30 min:
```
POST https://seu-dominio/api/cron/tick
Authorization: Bearer <CRON_SECRET>
```
O envio é idempotente: mesmo chamado várias vezes, cada lembrete sai uma vez só.

---

## Funcionalidades

### Upload múltiplo (rápido)
- Selecione ou arraste **até 60 fotos** por vez (configurável em `UPLOAD_MAX_FILES`). Colar com Ctrl+V também funciona.
- Cada foto é **otimizada no próprio aparelho**, em Web Workers paralelos: redimensionada para 2560px, convertida para WebP/JPEG e com a orientação EXIF corrigida. Uma foto de celular de 4–12 MB costuma virar 0,4–1,5 MB, com upload até 10× mais rápido.
- Vão **4 envios simultâneos**, com progresso por foto, novas tentativas automáticas com backoff, renovação da assinatura e opção de continuar em segundo plano. A tela não apaga durante o envio (Wake Lock).
- As fotos são registradas em micro-lotes e aparecem na galeria **enquanto o resto ainda sobe**.
- A galeria entrega miniaturas e versões otimizadas (`f_auto,q_auto`) via CDN do Cloudinary.

### Notificações
- **Push** (com o app fechado): recadinho novo, fotos novas, datas da agenda, mêsversário, aniversário de namoro e véspera/dia do reencontro. O admin também pode enviar uma notificação personalizada pelo painel.
- Para ativar, toque no **sino** no topo. No **iPhone**, o push só funciona com o app instalado na tela de início (iOS 16.4+), e o site mostra o passo a passo.
- **No app**: toasts elegantes para confirmações e erros.

### PWA (instalável)
- Ícone do coração na tela inicial, abre em tela cheia e funciona **offline**: o app fica em cache e a API e as fotos usam cache como reserva.
- Quando uma versão nova é publicada, aparece o aviso "Atualizar agora".

---

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | servidor de desenvolvimento (API + Vite/HMR) |
| `npm run build` | build de produção (site + servidor) |
| `npm start` | inicia o build de produção |
| `npm run check` | checagem de tipos (front, service worker e servidor) |
| `npm test` | testes (senhas, sessões, assinaturas do Cloudinary, datas) |
| `npm run setup` | completa o `.env` com segredos, VAPID e hashes de senha |
| `npm run hash-password -- "senha"` | gera o hash de uma senha (para trocar a senha de um perfil) |
| `npm run icons` | regenera os ícones PNG do app |

## Estrutura

```
web/                  front-end (raiz do Vite)
  *.html              páginas: index, galeria, admin, surpresa
  partials/           cabeçalho, rodapé, ícones (incluídos no build)
  public/             ícones do app, theme-init.js
  src/core/           api, sessão, tema, toasts, diálogos, push, PWA, layout
  src/upload/         compressão (Web Worker), fila de upload, painel
  src/pages/          lógica de cada página
  src/styles/         design system (tokens, base, componentes) + CSS por página
  src/sw/sw.ts        service worker (cache offline + push)
server/               API Express (segredos, perfis, validação, serviços)
shared/types.ts       contrato da API (tipos compartilhados)
supabase/schema.sql   schema + migração segura
tests/                testes (vitest)
legacy/               versão antiga, mantida só para consulta (pode apagar)
```

## Vindo da v1

1. Rode `supabase/schema.sql`. Ele adiciona as colunas novas, fecha o RLS e mantém seus dados.
2. Apague o upload preset unsigned do Cloudinary.
3. Por precaução, **gere uma nova anon key** no Supabase (*Settings → API → Reset*), já que a antiga ficava pública no `script.js`. Com o schema novo ela já não dá acesso a nada, mas é boa higiene.
4. Backups exportados pela v1 podem ser importados em **Painel → Backup**.
5. A senha de admin agora é definida no servidor (`npm run setup`) e vale em qualquer aparelho. A senha antiga, que ficava no `localStorage`, deixa de existir.
