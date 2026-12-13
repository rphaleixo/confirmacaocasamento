// Metadados de compartilhamento do site (o que o WhatsApp, o Instagram, o iMessage… mostram ao receber o link):
// título, descrição e imagem de miniatura. Esses aplicativos não executam JavaScript, então a tag <meta> precisa
// já vir no HTML — a rota /e/<slug> injeta estas tags antes de entregar a página.
const CHAVES = ['hero.noiva', 'hero.noivo', 'hero.data_display', 'hero.horario_display', 'compartilhar.msg_titulo', 'compartilhar.msg_descricao', 'compartilhar.imagem_url', 'compartilhar.imagem_propria', 'compartilhar.data_texto'];
export const IMAGEM_PADRAO = '/og-padrao.jpg';

// todo caractere fora do ASCII vira entidade numérica: as tags ficam corretas seja qual for a codificação da página
export function escapar(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[^\x00-\x7f]/gu, (c) => '&#' + c.codePointAt(0) + ';');
}

const limpo = (v) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function urlAbsoluta(valor, origem) {
  const v = String(valor || '').trim();
  if (!v) return '';
  if (v.startsWith('/') && !v.startsWith('//')) return origem + v;
  return /^https:\/\//i.test(v) ? v : '';
}

// Frase da contagem regressiva no título do link. Mesma regra do desenho da imagem (compartilhar.js, fraseContagem).
export function fraseContagem(dias) {
  const d = Math.max(0, Math.floor(Number(dias) || 0));
  return d === 0 ? 'É hoje!' : d === 1 ? 'Falta 1 dia' : 'Faltam ' + d + ' dias';
}
// ?faltam=N no link do convite: só aceita um número inteiro de 0 a 1000 (qualquer outra coisa é ignorada)
export function diasDoLink(valor) {
  const v = String(valor == null ? '' : valor).trim();
  return /^\d{1,4}$/.test(v) && Number(v) <= 1000 ? Number(v) : null;
}

// completo = false: link sem código de convite. A prévia não leva data nem a imagem gerada (que pode trazer a data).
// faltam = número de dias do lembrete "Faltam X dias" (link enviado pela fila do painel com &faltam=X): com a imagem
// gerada para esse número, a prévia do link mostra a contagem. Sem a imagem guardada, segue a prévia normal do convite.
export async function dadosDeCompartilhamento(db, evento, origem, completo = true, faltam = null) {
  const marcas = CHAVES.map(() => '?').join(',');
  const { results } = await db.prepare(`SELECT chave, valor FROM conteudo WHERE evento_id = ? AND chave IN (${marcas})`).bind(evento.id, ...CHAVES).all();
  const c = {};
  results.forEach((r) => { c[r.chave] = r.valor; });

  const aniversario = evento.tipo === 'aniversario';
  const noiva = limpo(c['hero.noiva']), noivo = limpo(c['hero.noivo']);
  const nomes = aniversario ? noiva : (noiva && noivo ? noiva + ' & ' + noivo : noiva || noivo);
  const tituloPadrao = nomes ? (aniversario ? 'Aniversário de ' + nomes : 'Casamento de ' + nomes) : limpo(evento.nome) || 'Convite';
  const titulo = limpo(c['compartilhar.msg_titulo']) || tituloPadrao;
  // a data vem sempre do que está no convite agora (não de uma cópia guardada junto com a imagem, que pode ficar velha)
  const data = completo ? [limpo(c['hero.data_display']), limpo(c['hero.horario_display'])].filter(Boolean).join(' · ') : '';
  const descricao = (completo ? limpo(c['compartilhar.msg_descricao']) : '') || ((data ? data + ' · ' : '') + 'Abra o convite e confirme sua presença');

  const propria = completo ? urlAbsoluta(c['compartilhar.imagem_propria'], origem) : '';
  const gerada = completo ? urlAbsoluta(c['compartilhar.imagem_url'], origem) : '';
  if (completo && faltam !== null) {
    const row = await db.prepare('SELECT valor FROM conteudo WHERE evento_id = ? AND chave = ?').bind(evento.id, 'compartilhar.contagem.' + faltam).first();
    const imgContagem = row ? urlAbsoluta(row.valor, origem) : '';
    if (imgContagem) {
      const frase = fraseContagem(faltam);
      return { titulo: frase + ' · ' + titulo, descricao: (data ? data + ' · ' : '') + 'Abra o convite e veja os detalhes', imagem: imgContagem, tamanhoConhecido: true, nomeSite: limpo(evento.nome) || titulo, alt: frase + ' para ' + (nomes || titulo) };
    }
  }
  const imagem = propria || gerada || origem + IMAGEM_PADRAO;
  return { titulo, descricao, imagem, tamanhoConhecido: !propria, nomeSite: limpo(evento.nome) || titulo, alt: 'Convite: ' + (nomes || titulo) };
}

export function tagsDeCompartilhamento(d) {
  const e = escapar;
  const linhas = [
    `<meta name="description" content="${e(d.descricao)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="pt_BR">',
    `<meta property="og:site_name" content="${e(d.nomeSite)}">`,
    `<meta property="og:title" content="${e(d.titulo)}">`,
    `<meta property="og:description" content="${e(d.descricao)}">`,
    `<meta property="og:image" content="${e(d.imagem)}">`,
    `<meta property="og:image:secure_url" content="${e(d.imagem)}">`,
    `<meta property="og:image:alt" content="${e(d.alt)}">`,
  ];
  if (d.tamanhoConhecido) linhas.push('<meta property="og:image:width" content="1200">', '<meta property="og:image:height" content="630">');
  linhas.push('<meta name="twitter:card" content="summary_large_image">', `<meta name="twitter:title" content="${e(d.titulo)}">`, `<meta name="twitter:description" content="${e(d.descricao)}">`, `<meta name="twitter:image" content="${e(d.imagem)}">`);
  return linhas.join('\n');
}
