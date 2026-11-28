-- ============================================================================
-- SITE ROMÂNTICO v2 — SCHEMA + MIGRAÇÃO SEGURA (Supabase / PostgreSQL)
-- ============================================================================
-- Idempotente: pode rodar num projeto novo OU por cima do schema antigo (v1).
-- Supabase → SQL Editor → New query → cole este arquivo → Run.
--
-- MODELO DE SEGURANÇA
--   • O navegador NÃO fala mais com o Supabase. Toda leitura/escrita passa pelo
--     servidor Node, que usa a service_role key (guardada só no servidor).
--   • RLS fica LIGADO e SEM políticas para anon/authenticated → mesmo que alguém
--     tenha a anon key antiga, não consegue ler nem alterar nada.
--   • As políticas abertas da v1 (qualquer um podia apagar/alterar tudo) são removidas.
-- ============================================================================

-- ── 1. Tabelas ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.config (
  id                     BIGINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome_casal             VARCHAR(120) NOT NULL DEFAULT 'Nosso Amor',
  inicio_relacionamento  DATE NOT NULL DEFAULT CURRENT_DATE,
  ultima_vez_vistos      DATE NOT NULL DEFAULT CURRENT_DATE,
  proximo_encontro       DATE NOT NULL DEFAULT CURRENT_DATE,
  mensagem_surpresa      TEXT,
  created_at             TIMESTAMPTZ DEFAULT now(),
  updated_at             TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.config ADD COLUMN IF NOT EXISTS mensagem_surpresa TEXT;

CREATE TABLE IF NOT EXISTS public.recadinhos (
  id         BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  autor      VARCHAR(50) NOT NULL CHECK (autor IN ('Amor', 'Eu')),
  mensagem   VARCHAR(200) NOT NULL,
  criado_em  TIMESTAMPTZ DEFAULT now(),
  aprovado   BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS public.fotos (
  id         BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  url        VARCHAR(500) NOT NULL,
  criado_em  TIMESTAMPTZ DEFAULT now()
);
-- Novas colunas da v2 (upload múltiplo assinado)
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS public_id VARCHAR(255);
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS width     INTEGER;
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS height    INTEGER;
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS bytes     INTEGER;
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS format    VARCHAR(10);
ALTER TABLE public.fotos ADD COLUMN IF NOT EXISTS legenda   VARCHAR(200);

CREATE TABLE IF NOT EXISTS public.agenda (
  id         BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  titulo     VARCHAR(255) NOT NULL,
  data       DATE NOT NULL,
  mensagem   TEXT,
  criado_em  TIMESTAMPTZ DEFAULT now()
);

-- Inscrições de notificações push (uma por aparelho/navegador)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id            BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  role          VARCHAR(10) NOT NULL DEFAULT 'guest' CHECK (role IN ('guest', 'partner', 'admin')),
  user_agent    VARCHAR(255),
  created_at    TIMESTAMPTZ DEFAULT now(),
  last_seen_at  TIMESTAMPTZ DEFAULT now()
);

-- Idempotência dos lembretes automáticos (evita notificação duplicada)
CREATE TABLE IF NOT EXISTS public.notificacoes_enviadas (
  chave       VARCHAR(120) PRIMARY KEY,
  enviado_em  TIMESTAMPTZ DEFAULT now()
);

-- Surpresas direcionadas: quem envia (de) NÃO consegue ler; só o destinatário (para),
-- e só a partir da data de revelação. O servidor aplica essas regras em toda consulta.
CREATE TABLE IF NOT EXISTS public.surpresas (
  id          BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  de          VARCHAR(10) NOT NULL CHECK (de   IN ('partner', 'admin')),
  para        VARCHAR(10) NOT NULL CHECK (para IN ('partner', 'admin')),
  titulo      VARCHAR(120),
  mensagem    TEXT NOT NULL CHECK (char_length(mensagem) BETWEEN 1 AND 2000),
  revelar_em  DATE NOT NULL DEFAULT CURRENT_DATE,
  aberta_em   TIMESTAMPTZ,
  criado_em   TIMESTAMPTZ DEFAULT now(),
  CHECK (de <> para)
);

-- ── 2. Índices ──────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_recadinhos_aprovado_criado ON public.recadinhos (aprovado, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_fotos_criado_em           ON public.fotos (criado_em DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fotos_public_id    ON public.fotos (public_id) WHERE public_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agenda_data               ON public.agenda (data);
CREATE INDEX IF NOT EXISTS idx_push_role                 ON public.push_subscriptions (role);
CREATE INDEX IF NOT EXISTS idx_surpresas_para            ON public.surpresas (para, revelar_em DESC);
CREATE INDEX IF NOT EXISTS idx_surpresas_de              ON public.surpresas (de, criado_em DESC);

-- ── 3. Segurança: RLS ligado, políticas públicas da v1 removidas ────────────

ALTER TABLE public.config                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recadinhos             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fotos                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacoes_enviadas  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.surpresas              ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "config_read_public"        ON public.config;
DROP POLICY IF EXISTS "config_update_public"      ON public.config;
DROP POLICY IF EXISTS "recadinhos_read_public"    ON public.recadinhos;
DROP POLICY IF EXISTS "recadinhos_insert_public"  ON public.recadinhos;
DROP POLICY IF EXISTS "recadinhos_update_public"  ON public.recadinhos;
DROP POLICY IF EXISTS "recadinhos_delete_public"  ON public.recadinhos;
DROP POLICY IF EXISTS "fotos_read_public"         ON public.fotos;
DROP POLICY IF EXISTS "fotos_insert_public"       ON public.fotos;
DROP POLICY IF EXISTS "fotos_delete_public"       ON public.fotos;
DROP POLICY IF EXISTS "agenda_read_public"        ON public.agenda;
DROP POLICY IF EXISTS "agenda_insert_public"      ON public.agenda;
DROP POLICY IF EXISTS "agenda_delete_public"      ON public.agenda;

-- Defesa extra: retira privilégios diretos dos papéis públicos da API REST.
-- (service_role ignora RLS e continua com acesso total — usado só pelo servidor.)
REVOKE ALL ON public.config, public.recadinhos, public.fotos, public.agenda,
              public.push_subscriptions, public.notificacoes_enviadas, public.surpresas
  FROM anon, authenticated;

-- ── 4. Dados iniciais ───────────────────────────────────────────────────────

INSERT INTO public.config (id, nome_casal, inicio_relacionamento, ultima_vez_vistos, proximo_encontro)
VALUES (1, 'Nosso Amor', CURRENT_DATE, CURRENT_DATE, CURRENT_DATE + INTERVAL '7 days')
ON CONFLICT (id) DO NOTHING;

-- v2.4: a antiga "mensagem da página Surpresa" (visível para todos) vira uma surpresa
-- do admin para o amor. Roda uma única vez: depois o campo antigo fica vazio.
INSERT INTO public.surpresas (de, para, titulo, mensagem)
SELECT 'admin', 'partner', 'Surpresa!', left(mensagem_surpresa, 2000)
FROM public.config
WHERE id = 1 AND nullif(trim(mensagem_surpresa), '') IS NOT NULL;
UPDATE public.config SET mensagem_surpresa = NULL WHERE id = 1 AND mensagem_surpresa IS NOT NULL;

-- Limpeza periódica opcional (rode quando quiser):
-- DELETE FROM public.notificacoes_enviadas WHERE enviado_em < now() - INTERVAL '120 days';
