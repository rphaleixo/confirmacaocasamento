// Migrações automáticas do banco (D1). Rodam sozinhas na primeira requisição após cada deploy:
// o site confere a tabela _migracoes, aplica as pendentes em ordem e registra cada uma.
// Cada migração roda numa transação única (db.batch) — ou aplica inteira ou não aplica nada.
//
// Para mudar o banco no futuro: acrescente um item NO FIM da lista MIGRACOES (nunca edite os
// antigos) e atualize schema.sql, que continua sendo o retrato do banco para instalações novas.

async function tabelaExiste(db, nome) {
  const row = await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").bind(nome).first();
  return !!row;
}

const MIGRACOES = [
  {
    id: '001-multi-evento',
    // Retorna a lista de comandos, ou null se não há nada a fazer (banco já nasceu no formato novo
    // via schema.sql, ou ainda nem foi inicializado).
    async comandos(db) {
      if (await tabelaExiste(db, 'eventos')) return null;
      if (!(await tabelaExiste(db, 'grupos'))) return null;
      return [
        `CREATE TABLE eventos (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           slug TEXT NOT NULL UNIQUE,
           nome TEXT NOT NULL,
           criado_em TEXT,
           admin_usuario TEXT,
           admin_senha_salt TEXT,
           admin_senha_hash TEXT
         )`,
        "INSERT INTO eventos (id, slug, nome, criado_em) VALUES (1, 'casamento', 'Casamento', datetime('now'))",
        'ALTER TABLE grupos ADD COLUMN evento_id INTEGER NOT NULL DEFAULT 1',
        'CREATE INDEX idx_grupos_evento ON grupos(evento_id)',
        'ALTER TABLE recados ADD COLUMN evento_id INTEGER NOT NULL DEFAULT 1',
        'CREATE INDEX idx_recados_evento ON recados(evento_id)',
        `CREATE TABLE conteudo_novo (
           evento_id INTEGER NOT NULL REFERENCES eventos(id),
           chave TEXT NOT NULL,
           valor TEXT,
           PRIMARY KEY (evento_id, chave)
         )`,
        'INSERT INTO conteudo_novo (evento_id, chave, valor) SELECT 1, chave, valor FROM conteudo',
        'DROP TABLE conteudo',
        'ALTER TABLE conteudo_novo RENAME TO conteudo',
      ];
    },
  },
  {
    id: '002-tipos-e-acessos',
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('eventos') WHERE name = 'tipo'").first();
      if (tem) return null;
      return [
        "ALTER TABLE eventos ADD COLUMN tipo TEXT NOT NULL DEFAULT 'casamento'",
        `CREATE TABLE IF NOT EXISTS acessos (
           evento_id INTEGER NOT NULL REFERENCES eventos(id),
           dia TEXT NOT NULL,
           visitas INTEGER NOT NULL DEFAULT 0,
           PRIMARY KEY (evento_id, dia)
         )`,
      ];
    },
  },
  {
    id: '003-presentes-opcoes',
    // Presentes: as formas de presentear (lista, lista externa, dicas, PIX) passam a ter interruptor próprio e a
    // chamada de presentes ganha destino e layout. Eventos existentes ficam com o mesmo comportamento de antes.
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos')) || !(await tabelaExiste(db, 'conteudo'))) return null;
      const valor = (chave) => `(SELECT valor FROM conteudo c WHERE c.evento_id = e.id AND c.chave = '${chave}')`;
      const semItens = `(${valor('presentes.itens')} IS NULL OR ${valor('presentes.itens')} NOT LIKE '%"nome"%')`;
      const temUrl = `(COALESCE(${valor('presentes.cta_url')}, '') NOT IN ('', '#'))`;
      const secaoDesligada = `(COALESCE(${valor('secao.presentes.ativa')}, '1') = '0')`;
      const ins = (chave, expr) => `INSERT OR IGNORE INTO conteudo (evento_id, chave, valor) SELECT e.id, '${chave}', ${expr} FROM eventos e`;
      return [
        ins('presentes.mostrar_lista', "'1'"),
        ins('presentes.mostrar_infos', "'1'"),
        ins('presentes.mostrar_externa', `CASE WHEN ${temUrl} AND ${semItens} AND COALESCE(${valor('presentes.mostrar_lista')}, '1') <> '0' THEN '1' ELSE '0' END`),
        ins('presentes.mostrar_pix', `CASE WHEN COALESCE(${valor('presentes.chave_pix')}, '') <> '' THEN '1' ELSE '0' END`),
        ins('presente_teaser.destino', `CASE WHEN ${secaoDesligada} AND ${temUrl} THEN 'externo' ELSE 'secao' END`),
        ins('presente_teaser.url_externa', `CASE WHEN ${secaoDesligada} AND ${temUrl} THEN ${valor('presentes.cta_url')} ELSE '' END`),
        ins('presente_teaser.layout', "'medio'"),
      ];
    },
  },
  {
    id: '004-presentes-textos',
    // Campos em branco agora ficam em branco no site: os textos que antes tinham padrão embutido passam a ser gravados
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos')) || !(await tabelaExiste(db, 'conteudo'))) return null;
      const ins = (chave, texto) => `INSERT OR IGNORE INTO conteudo (evento_id, chave, valor) SELECT e.id, '${chave}', '${texto}' FROM eventos e`;
      return [
        ins('presentes.lista_cta_label', 'Ver lista de presentes →'),
        ins('presentes.pix_titulo', 'Prefere enviar um PIX?'),
      ];
    },
  },
  {
    id: '005-textos-configuraveis',
    // Textos que estavam fixos no site (opções de presentear, criança na confirmação) passam a ser campos editáveis
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos')) || !(await tabelaExiste(db, 'conteudo'))) return null;
      const ins = (chave, texto) => `INSERT OR IGNORE INTO conteudo (evento_id, chave, valor) SELECT e.id, '${chave}', '${texto}' FROM eventos e`;
      return [
        ins('presentes.lista_opcao_titulo', 'Escolha na nossa lista'),
        ins('presentes.lista_opcao_texto', 'Veja os presentes e marque o que você vai dar, para ninguém repetir.'),
        ins('presentes.externa_titulo', 'Lista em outra loja'),
        ins('presentes.externa_texto', 'Nossa lista está em outro site. Você será levado até lá.'),
        ins('presentes.infos_titulo', 'Dicas para presentear'),
        ins('rsvp.criancas_mostrar', '1'),
        ins('rsvp.criancas_botao', 'Adicionar criança que não está na lista'),
        ins('rsvp.criancas_placeholder', 'Nome da criança'),
      ];
    },
  },
  {
    id: '006-respostas-e-nomes',
    // Confirmação com três respostas (sim / não sei / não), nome de tratamento e código individual por convidado
    async comandos(db) {
      if (!(await tabelaExiste(db, 'convidados'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('convidados') WHERE name = 'resposta'").first();
      if (tem) return null;
      return [
        'ALTER TABLE convidados ADD COLUMN resposta TEXT',
        'ALTER TABLE convidados ADD COLUMN como_chamar TEXT',
        'ALTER TABLE convidados ADD COLUMN tratamento TEXT',
        'ALTER TABLE convidados ADD COLUMN codigo_individual TEXT',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_convidados_codigo_ind ON convidados(codigo_individual) WHERE codigo_individual IS NOT NULL',
        // crianças nasciam "confirmadas" no cadastro: agora quem responde é o convidado
        "UPDATE convidados SET confirmado = 0 WHERE tipo = 'crianca' AND confirmado = 1 AND codigo_grupo IN (SELECT codigo FROM grupos WHERE data_confirmacao IS NULL OR data_confirmacao = '')",
        "UPDATE convidados SET resposta = 'sim' WHERE confirmado = 1",
        "UPDATE convidados SET resposta = 'nao' WHERE confirmado = 0 AND codigo_grupo IN (SELECT codigo FROM grupos WHERE data_confirmacao IS NOT NULL AND data_confirmacao <> '')",
      ];
    },
  },
  {
    id: '007-saudacao',
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos')) || !(await tabelaExiste(db, 'conteudo'))) return null;
      return ["INSERT OR IGNORE INTO conteudo (evento_id, chave, valor) SELECT e.id, 'hero.convite_prefixo', 'Convite para' FROM eventos e"];
    },
  },  {
    id: '008-lembrancas',
    // controle privado do anfitrião: tabelas próprias, fora do conteúdo público do site
    async comandos() {
      return [
        `CREATE TABLE IF NOT EXISTS lembrancas (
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
)`,
        'CREATE INDEX IF NOT EXISTS idx_lembrancas_evento ON lembrancas(evento_id)',
        `CREATE TABLE IF NOT EXISTS lembranca_itens (
  lembranca_id INTEGER NOT NULL,
  convidado_id INTEGER NOT NULL,
  evento_id INTEGER NOT NULL,
  situacao TEXT,                                -- NULL = automática (pelo critério) | 'planejada' | 'separada' | 'entregue' | 'nao_recebe'
  info TEXT,
  comentario TEXT,
  atualizado_em TEXT,
  PRIMARY KEY (lembranca_id, convidado_id)
)`,
        'CREATE INDEX IF NOT EXISTS idx_lembranca_itens_evento ON lembranca_itens(evento_id)',
      ];
    },
  },
  {
    id: '009-admin-master',
    // login do administrador geral editável pelo painel (senha guardada só como hash com sal)
    async comandos() {
      return [`CREATE TABLE IF NOT EXISTS admin_master (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  usuario TEXT NOT NULL,
  senha_salt TEXT NOT NULL,
  senha_hash TEXT NOT NULL,
  atualizado_em TEXT
)`];
    },
  },
  {
    id: '010-publicacao',
    // convite pode ficar "em preparação" até o anfitrião publicar; eventos que já existem continuam publicados
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('eventos') WHERE name = 'publicado'").first();
      if (tem) return null;
      return [
        'ALTER TABLE eventos ADD COLUMN publicado INTEGER NOT NULL DEFAULT 1',
        'ALTER TABLE eventos ADD COLUMN token_rascunho TEXT',
      ];
    },
  },
  {
    id: '011-removidos',
    // "Removidos recentemente": guarda o que o anfitrião tirou da lista por 30 dias
    async comandos() {
      return [`CREATE TABLE IF NOT EXISTS removidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,           -- 'pessoa' | 'grupo'
  titulo TEXT NOT NULL,
  detalhe TEXT,
  dados TEXT NOT NULL,          -- retrato em JSON do que saiu (grupo, pessoas e anotações de lembranças)
  removido_em TEXT NOT NULL
)`, 'CREATE INDEX IF NOT EXISTS idx_removidos_evento ON removidos(evento_id)'];
    },
  },
  {
    id: '012-entrar-com-google',
    async comandos() {
      return [`CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,            -- 'master' | 'evento'
  evento_id INTEGER,
  email TEXT,
  criado_em TEXT,
  expira_em TEXT NOT NULL
)`, `CREATE TABLE IF NOT EXISTS admin_google (
  email TEXT NOT NULL,           -- e-mail da conta Google (minúsculas)
  evento_id INTEGER NOT NULL,    -- 0 = administrador geral
  criado_em TEXT,
  PRIMARY KEY (email, evento_id)
)`];
    },
  },
  {
    id: '013-convite-de-acesso',
    async comandos() {
      return [`CREATE TABLE IF NOT EXISTS convites_acesso (
  token_hash TEXT PRIMARY KEY,
  evento_id INTEGER NOT NULL,
  criado_em TEXT,
  expira_em TEXT NOT NULL,
  usado_em TEXT
)`, `CREATE TABLE IF NOT EXISTS codigos_troca (
  codigo_hash TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  evento_id INTEGER,
  email TEXT,
  expira_em TEXT NOT NULL
)`];
    },
  },
  {
    // quem abriu o convite pelo link individual: a abertura é registrada por pessoa, não só pelo grupo
    id: '014-aberto-por-pessoa',
    async comandos(db) {
      // instalações novas já recebem a coluna pelo schema.sql: só cria se ainda não existir
      if (!(await tabelaExiste(db, 'convidados'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('convidados') WHERE name = 'aberto_em'").first();
      if (tem) return null;
      return ['ALTER TABLE convidados ADD COLUMN aberto_em TEXT'];
    },
  },
  {
    // assistente do convite: em que passo o anfitrião parou e se já concluiu (guardado no servidor para continuar em outro aparelho)
    id: '015-assistente-do-convite',
    async comandos(db) {
      if (!(await tabelaExiste(db, 'eventos'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('eventos') WHERE name = 'assistente_passo'").first();
      if (tem) return null;
      return ['ALTER TABLE eventos ADD COLUMN assistente_passo TEXT', 'ALTER TABLE eventos ADD COLUMN assistente_concluido INTEGER NOT NULL DEFAULT 0'];
    },
  },
  {
    // dados para a portaria (locais com entrada controlada): nome completo como no documento, CPF e o carro em que a pessoa chega
    id: '016-dados-portaria',
    async comandos(db) {
      if (!(await tabelaExiste(db, 'convidados'))) return null;
      const tem = await db.prepare("SELECT 1 AS ok FROM pragma_table_info('convidados') WHERE name = 'cpf'").first();
      if (tem) return null;
      return [
        'ALTER TABLE convidados ADD COLUMN nome_documento TEXT',
        'ALTER TABLE convidados ADD COLUMN cpf TEXT',
        'ALTER TABLE convidados ADD COLUMN veiculo TEXT',
        'ALTER TABLE convidados ADD COLUMN veiculo_placa TEXT',
        'ALTER TABLE convidados ADD COLUMN veiculo_modelo TEXT',
      ];
    },
  },
];

let emAndamento = null; // uma verificação por instância do worker

export function garantirMigracoes(db) {
  if (!emAndamento) {
    emAndamento = executar(db).catch((e) => {
      emAndamento = null; // tenta de novo na próxima requisição
      throw e;
    });
  }
  return emAndamento;
}

async function aplicadas(db) {
  const { results } = await db.prepare('SELECT id FROM _migracoes').all();
  return new Set(results.map((r) => r.id));
}

async function executar(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS _migracoes (id TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL)').run();
  let feitas = await aplicadas(db);

  for (const m of MIGRACOES) {
    if (feitas.has(m.id)) continue;
    const comandos = await m.comandos(db);
    const registro = db.prepare('INSERT OR IGNORE INTO _migracoes (id, aplicada_em) VALUES (?, ?)').bind(m.id, new Date().toISOString());
    try {
      await db.batch([...(comandos || []).map((c) => db.prepare(c)), registro]);
    } catch (e) {
      // duas requisições simultâneas podem disputar a mesma migração: se a outra já concluiu, segue
      feitas = await aplicadas(db);
      if (!feitas.has(m.id)) throw e;
    }
  }
}
