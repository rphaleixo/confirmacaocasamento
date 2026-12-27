// Confirmação pelo LINK ÚNICO do evento (Confirmação de presença › "Link único: todos confirmam pelo mesmo link").
// Público, sem código: quem abre o endereço do evento informa quem vai (nome, adulto ou criança, resposta e, se o evento
// pede, os dados da portaria). Cada envio vira um grupo novo no painel, com um código longo e sorteado que volta só para
// o navegador de quem enviou: com ele a pessoa vê e muda a própria resposta (pelo fluxo normal de /api/rsvp). O endereço
// geral nunca mostra resposta de ninguém.
//   POST ?e=<evento>  body: { responsavel, contatoResponsavel, pessoas: [{ nome, tipo, resposta, cpf? }], veiculo? }
import { jsonResponse, resolverEvento, eventoNaoEncontrado, gerarCodigoSecreto, recalcularStatusGrupo } from '../_lib.js';
import PORTARIA from '../../portaria.js';

const RESPOSTAS = ['sim', 'nao_sei', 'nao'];
const MAX_PESSOAS = 12;

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const evento = await resolverEvento(db, request);
  if (!evento) return eventoNaoEncontrado();
  const payload = await request.json().catch(() => null);
  if (!payload || typeof payload !== 'object') return jsonResponse({ erro: 'Não entendi os dados enviados.' }, 400);

  // só vale para evento publicado, no modo link único e dentro do prazo
  const ev = await db.prepare('SELECT publicado FROM eventos WHERE id = ?').bind(evento.id).first();
  const { results } = await db.prepare("SELECT chave, valor FROM conteudo WHERE evento_id = ? AND chave IN ('rsvp.modo', 'hero.prazo_iso', 'rsvp.portaria', 'rsvp.portaria_veiculo')").bind(evento.id).all();
  const cfg = Object.fromEntries(results.map((r) => [r.chave, r.valor]));
  if (cfg['rsvp.modo'] !== 'link_unico') return jsonResponse({ erro: 'Este convite usa link pessoal. Peça o seu link a quem te convidou.' }, 403);
  if (!ev || ev.publicado === 0) return jsonResponse({ erro: 'O convite ainda não foi publicado. Tente de novo em breve.' }, 403);
  const limite = cfg['hero.prazo_iso'] ? new Date(cfg['hero.prazo_iso']).getTime() : NaN;
  if (Number.isFinite(limite) && Date.now() > limite) return jsonResponse({ erro: 'O prazo para confirmar terminou. Se precisar de alguma coisa, fale com quem enviou o convite.' });

  // quem responde
  const responsavel = PORTARIA.limparNome(payload.responsavel).slice(0, 80);
  const contato = String(payload.contatoResponsavel || '').trim().slice(0, 30);
  const digitosTel = contato.replace(/\D/g, '').length;
  if (responsavel.length < 2) return jsonResponse({ erro: 'Escreva seu nome para sabermos quem respondeu.' });
  if (digitosTel < 10 || digitosTel > 13) return jsonResponse({ erro: 'Confira o seu WhatsApp: precisa ter DDD e 8 ou 9 dígitos.' });

  // as pessoas
  const lista = Array.isArray(payload.pessoas) ? payload.pessoas : [];
  if (!lista.length) return jsonResponse({ erro: 'Adicione ao menos uma pessoa.' });
  if (lista.length > MAX_PESSOAS) return jsonResponse({ erro: 'São muitas pessoas de uma vez. Envie no máximo ' + MAX_PESSOAS + ' por confirmação.' });
  const portaria = PORTARIA.ativa(cfg), comCarro = PORTARIA.perguntaVeiculo(cfg);
  const pessoas = [];
  for (const bruta of lista) {
    const nome = PORTARIA.limparNome(bruta && bruta.nome);
    const tipo = bruta && bruta.tipo === 'crianca' ? 'crianca' : 'adulto';
    const resposta = bruta && RESPOSTAS.includes(bruta.resposta) ? bruta.resposta : null;
    if (nome.length < 2) return jsonResponse({ erro: 'Escreva o nome de cada pessoa.' });
    if (!resposta) return jsonResponse({ erro: 'Escolha uma resposta para ' + nome + '.' });
    const p = { nome, tipo, resposta, cpf: null };
    if (portaria && resposta === 'sim') {
      p.cpf = PORTARIA.digitos(bruta.cpf) || null;
      const problema = PORTARIA.problemaPessoa({ nome, tipo, nomeDocumento: nome, cpf: p.cpf || '' });
      if (problema) return jsonResponse({ erro: problema });
    }
    pessoas.push(p);
  }
  let carro = null;
  if (portaria && comCarro && pessoas.some((p) => p.resposta === 'sim')) {
    const v = payload.veiculo || {};
    carro = { vai: v.vai === true ? true : v.vai === false ? false : undefined, placa: PORTARIA.normalizarPlaca(v.placa), modelo: PORTARIA.limparModelo(v.modelo) };
    const problema = PORTARIA.problemaVeiculo(carro);
    if (problema) return jsonResponse({ erro: problema });
  }

  // o grupo leva o nome de quem respondeu; se já houver um igual, ganha um número (a importação de planilhas acha grupos pelo nome)
  let nomeGrupo = responsavel;
  for (let n = 2; n < 50; n++) {
    const igual = await db.prepare('SELECT 1 AS ok FROM grupos WHERE evento_id = ? AND lower(nome_grupo) = lower(?)').bind(evento.id, nomeGrupo).first();
    if (!igual) break;
    nomeGrupo = responsavel + ' (' + n + ')';
  }
  const codigo = await gerarCodigoSecreto(db); // longo e sorteado: o link particular de quem respondeu não é adivinhável
  const agora = new Date().toISOString();
  // tudo numa só gravação: o grupo e as pessoas entram juntos, ou nada entra
  const comandos = [
    db.prepare("INSERT INTO grupos (codigo, evento_id, nome_grupo, status_abertura, data_abertura, status_confirmacao, data_confirmacao, responsavel, contato_responsavel) VALUES (?, ?, ?, 'Aberto', ?, 'Pendente', ?, ?, ?)")
      .bind(codigo, evento.id, nomeGrupo, agora, agora, responsavel, contato),
  ];
  pessoas.forEach((p, i) => {
    const vai = p.resposta === 'sim', dadosPortaria = portaria && vai;
    comandos.push(db.prepare('INSERT INTO convidados (nome, telefone, codigo_grupo, confirmado, tipo, resposta, nome_documento, cpf, veiculo, veiculo_placa, veiculo_modelo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(p.nome, i === 0 ? contato : '', codigo, vai ? 1 : 0, p.tipo, p.resposta,
        dadosPortaria ? p.nome : null, dadosPortaria ? p.cpf : null,
        dadosPortaria && carro ? (carro.vai ? 'carro' : 'sem') : null, dadosPortaria && carro && carro.vai ? carro.placa : null, dadosPortaria && carro && carro.vai ? carro.modelo : null));
  });
  await db.batch(comandos);
  await recalcularStatusGrupo(db, codigo);
  return jsonResponse({ ok: true, codigo });
}
