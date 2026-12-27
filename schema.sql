-- Cada evento (casamento, aniversário, etc.) tem seu próprio endereço (/e/<slug>),
-- conteúdo, grupos, convidados e recados.
CREATE TABLE eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  criado_em TEXT,
  -- template do evento (ver functions/_tipos.js): define módulos e padrões
  tipo TEXT NOT NULL DEFAULT 'casamento',
  -- login próprio do painel do evento (senha guardada só como hash)
  admin_usuario TEXT,
  admin_senha_salt TEXT,
  admin_senha_hash TEXT,
  -- 0 = convite em preparação: os convidados veem a página "Em breve" (o anfitrião vê o site real com o token do rascunho)
  publicado INTEGER NOT NULL DEFAULT 1,
  token_rascunho TEXT,
  -- assistente do convite: passo em que o anfitrião parou (NULL = nunca abriu) e se já concluiu
  assistente_passo TEXT,
  assistente_concluido INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE grupos (
  codigo TEXT PRIMARY KEY,
  evento_id INTEGER NOT NULL REFERENCES eventos(id),
  nome_grupo TEXT NOT NULL,
  status_abertura TEXT NOT NULL DEFAULT 'Não aberto',
  data_abertura TEXT,
  status_confirmacao TEXT NOT NULL DEFAULT 'Pendente',
  data_confirmacao TEXT,
  responsavel TEXT,
  contato_responsavel TEXT
);

CREATE INDEX idx_grupos_evento ON grupos(evento_id);

CREATE TABLE convidados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  telefone TEXT,
  codigo_grupo TEXT NOT NULL REFERENCES grupos(codigo),
  confirmado INTEGER NOT NULL DEFAULT 0,
  tipo TEXT NOT NULL DEFAULT 'adulto' CHECK (tipo IN ('adulto','crianca')),
  resposta TEXT,            -- 'sim' | 'nao_sei' | 'nao' | NULL (ainda não respondeu); confirmado = 1 só quando 'sim'
  como_chamar TEXT,         -- como a pessoa prefere ser chamada (opcional)
  tratamento TEXT,          -- pronome de tratamento que antecede o nome (Sr., Sra., Tio...)
  codigo_individual TEXT,   -- código do link individual (opcional, criado sob demanda)
  aberto_em TEXT,           -- quando a pessoa abriu o convite pelo link individual
  -- dados para a portaria (só quando o evento pede; só de quem vai): nome como no documento, CPF (11 dígitos) e o carro
  nome_documento TEXT,
  cpf TEXT,
  veiculo TEXT,             -- 'carro' | 'sem' | NULL (não perguntado)
  veiculo_placa TEXT,
  veiculo_modelo TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_convidados_codigo_ind ON convidados(codigo_individual) WHERE codigo_individual IS NOT NULL;

CREATE INDEX idx_convidados_grupo ON convidados(codigo_grupo);

-- Conteúdo editável do site (textos, fotos, toggles de seção, configurações) por evento —
-- chave-valor livre, assim cada campo novo do front não exige migração de schema.
CREATE TABLE conteudo (
  evento_id INTEGER NOT NULL REFERENCES eventos(id),
  chave TEXT NOT NULL,
  valor TEXT,
  PRIMARY KEY (evento_id, chave)
);

-- Mural de recados dos convidados — moderado antes de aparecer publicamente.
CREATE TABLE recados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL REFERENCES eventos(id),
  nome TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  aprovado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT
);

CREATE INDEX idx_recados_evento ON recados(evento_id);

-- Visitas ao site de cada evento, agregadas por dia (UTC) — alimenta os dados de uso do admin master.
CREATE TABLE acessos (
  evento_id INTEGER NOT NULL REFERENCES eventos(id),
  dia TEXT NOT NULL,
  visitas INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (evento_id, dia)
);

-- Lembranças (brindes) que o anfitrião planeja dar aos convidados. Controle EXCLUSIVO do painel do
-- anfitrião: fica em tabelas próprias (nunca em "conteudo", que é público) e nenhuma rota pública lê estas tabelas.
CREATE TABLE IF NOT EXISTS lembrancas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  descricao TEXT,
  publico TEXT NOT NULL DEFAULT 'todos',        -- 'todos' | 'adultos' | 'criancas'
  presenca TEXT NOT NULL DEFAULT 'qualquer',    -- 'qualquer' | 'confirmados' | 'confirmados_talvez'
  info_rotulo TEXT,                             -- o que anotar de cada convidado (ex.: "Tamanho do calçado")
  info_opcoes TEXT,                             -- lista de opções em JSON (vazio = texto livre)
  info_obrigatoria INTEGER NOT NULL DEFAULT 0,
  ordem INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_lembrancas_evento ON lembrancas(evento_id);

CREATE TABLE IF NOT EXISTS lembranca_itens (
  lembranca_id INTEGER NOT NULL,
  convidado_id INTEGER NOT NULL,
  evento_id INTEGER NOT NULL,
  situacao TEXT,                                -- NULL = automática (pelo critério) | 'planejada' | 'separada' | 'entregue' | 'nao_recebe'
  info TEXT,
  comentario TEXT,
  atualizado_em TEXT,
  PRIMARY KEY (lembranca_id, convidado_id)
);
CREATE INDEX IF NOT EXISTS idx_lembranca_itens_evento ON lembranca_itens(evento_id);

-- Login do administrador master trocado pelo painel (uma linha só). Existindo, vale no lugar dos secrets ADMIN_USER/ADMIN_PASSWORD.
CREATE TABLE IF NOT EXISTS admin_master (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  usuario TEXT NOT NULL,
  senha_salt TEXT NOT NULL,
  senha_hash TEXT NOT NULL,
  atualizado_em TEXT
);

-- Convidados e grupos removidos pelo anfitrião: ficam guardados por 30 dias para poderem ser restaurados.
CREATE TABLE IF NOT EXISTS removidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,           -- 'pessoa' | 'grupo'
  titulo TEXT NOT NULL,
  detalhe TEXT,
  dados TEXT NOT NULL,          -- retrato em JSON do que saiu (grupo, pessoas e anotações de lembranças)
  removido_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_removidos_evento ON removidos(evento_id);

-- Entrar com Google: sessões do painel (guardamos só o hash do código) e e-mails Google com acesso (evento_id 0 = administrador geral).
CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,            -- 'master' | 'evento'
  evento_id INTEGER,
  email TEXT,
  criado_em TEXT,
  expira_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_google (
  email TEXT NOT NULL,           -- e-mail da conta Google (minúsculas)
  evento_id INTEGER NOT NULL,    -- 0 = administrador geral
  criado_em TEXT,
  PRIMARY KEY (email, evento_id)
);

-- Convite de acesso do anfitrião (link de uso único) e código curto de troca de sessão entre vemnafesta.com e o subdomínio do evento.
CREATE TABLE IF NOT EXISTS convites_acesso (
  token_hash TEXT PRIMARY KEY,
  evento_id INTEGER NOT NULL,
  criado_em TEXT,
  expira_em TEXT NOT NULL,
  usado_em TEXT
);
CREATE TABLE IF NOT EXISTS codigos_troca (
  codigo_hash TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  evento_id INTEGER,
  email TEXT,
  expira_em TEXT NOT NULL
);
