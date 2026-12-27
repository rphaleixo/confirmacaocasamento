// API pública de RSVP — sem autenticação, é o que o convidado usa a partir do link ?c=CODIGO
// O código pode ser de um grupo (todos respondem juntos) ou individual (só aquela pessoa responde).
// Cada pessoa responde "sim", "não sei" ou "não", e pode mudar de ideia até o fim do prazo do evento.
import { jsonResponse, recalcularStatusGrupo, gravarResposta, nomeParaChamar } from '../_lib.js';
import PORTARIA from '../../portaria.js'; // regra única dos dados para a portaria (a mesma que o convite usa)

const RESPOSTAS = ['sim', 'nao_sei', 'nao'];

// Acha o grupo (e, se for o caso, a pessoa) a que o código pertence
async function resolverCodigo(db, codigo) {
  let grupo = await db.prepare('SELECT * FROM grupos WHERE codigo = ?').bind(codigo).first();
  if (grupo) return { grupo, individual: null };
  const pessoa = await db.prepare('SELECT * FROM convidados WHERE codigo_individual = ?').bind(codigo).first();
  if (!pessoa) return null;
  grupo = await db.prepare('SELECT * FROM grupos WHERE codigo = ?').bind(pessoa.codigo_grupo).first();
  return grupo ? { grupo, individual: pessoa } : null;
}

// O prazo é o do evento (Capa › Data e prazo). Sem prazo definido, a resposta fica sempre aberta.
// Configuração da portaria do evento: { ativa, veiculo }
async function configPortaria(db, eventoId) {
  const { results } = await db.prepare("SELECT chave, valor FROM conteudo WHERE evento_id = ? AND chave IN ('rsvp.portaria', 'rsvp.portaria_veiculo')").bind(eventoId).all();
  const c = Object.fromEntries(results.map((r) => [r.chave, r.valor]));
  return { ativa: PORTARIA.ativa(c), veiculo: PORTARIA.perguntaVeiculo(c) };
}

async function prazoEncerrado(db, eventoId) {
  const row = await db.prepare("SELECT valor FROM conteudo WHERE evento_id = ? AND chave = 'hero.prazo_iso'").bind(eventoId).first();
  const limite = row && row.valor ? new Date(row.valor).getTime() : NaN;
  return { encerrado: Number.isFinite(limite) && Date.now() > limite, limite: Number.isFinite(limite) ? row.valor : '' };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const codigo = (url.searchParams.get('c') || '').trim().toUpperCase();
  if (!codigo) return jsonResponse({ erro: 'Código não informado.' });

  const db = env.DB;
  const achou = await resolverCodigo(db, codigo);
  if (!achou) return jsonResponse({ erro: 'Convite não encontrado. Confira o link recebido.' });
  const { grupo, individual } = achou;

  // a abertura é sempre do código que foi aberto: o link individual marca só aquela pessoa (e o grupo passa a ter alguém que abriu);
  // o link do grupo marca o grupo. Abrir o endereço do evento sem código não marca nada.
  if (individual && !individual.aberto_em) {
    await db.prepare('UPDATE convidados SET aberto_em = ? WHERE id = ? AND aberto_em IS NULL').bind(new Date().toISOString(), individual.id).run();
  }
  if (grupo.status_abertura !== 'Aberto') {
    await db
      .prepare('UPDATE grupos SET status_abertura = ?, data_abertura = ? WHERE codigo = ?')
      .bind('Aberto', new Date().toISOString(), grupo.codigo)
      .run();
    await recalcularStatusGrupo(db, grupo.codigo); // "abriu, sem resposta" faz parte da situação guardada do grupo
  }

  const { results: todos } = await db.prepare('SELECT * FROM convidados WHERE codigo_grupo = ? ORDER BY id').bind(grupo.codigo).all();
  const results = individual ? todos.filter((r) => r.id === individual.id) : todos;
  // para avisar "só crianças confirmadas": quantos adultos o grupo tem e quantos, fora deste link, já disseram sim
  const adultosNoGrupo = todos.filter((r) => r.tipo !== 'crianca').length;
  const outrosAdultosSim = todos.filter((r) => r.tipo !== 'crianca' && r.resposta === 'sim' && !results.some((x) => x.id === r.id)).length;
  const prazo = await prazoEncerrado(db, grupo.evento_id);
  const portaria = await configPortaria(db, grupo.evento_id);
  // carro já informado (de quem respondeu por este link): vale para preencher o formulário de novo
  const comCarro = results.find((r) => r.veiculo);

  return jsonResponse({
    escopo: individual ? 'individual' : 'grupo',
    grupo: grupo.nome_grupo,
    // dados da portaria: o CPF nunca sai inteiro (quem tem o link vê só o meio); o nome do documento e o carro voltam para conferir
    convidados: results.map((r) => Object.assign({ id: r.id, nome: r.nome, tipo: r.tipo, resposta: r.resposta || null, chamar: nomeParaChamar(r) },
      portaria.ativa ? { nomeDocumento: r.nome_documento || '', temCpf: !!r.cpf, cpfMascarado: PORTARIA.mascararCpf(r.cpf) } : {})),
    portaria: portaria.ativa ? { veiculo: portaria.veiculo, carro: comCarro ? { vai: comCarro.veiculo === 'carro', placa: comCarro.veiculo_placa || '', modelo: comCarro.veiculo_modelo || '' } : null } : null,
    adultosNoGrupo,
    outrosAdultosSim,
    respondeu: results.some((r) => !!r.resposta),
    statusConfirmacao: grupo.status_confirmacao,
    prazoEncerrado: prazo.encerrado,
    prazoIso: prazo.limite,
  });
}

export async function onRequestPost({ request, env }) {
  let payload;
  try {
    payload = JSON.parse(await request.text());
  } catch (e) {
    return jsonResponse({ erro: 'Não entendi os dados enviados.' });
  }

  const codigo = String(payload.codigo || '').trim().toUpperCase();
  if (!codigo) return jsonResponse({ erro: 'Código não informado.' });

  const db = env.DB;
  const achou = await resolverCodigo(db, codigo);
  if (!achou) return jsonResponse({ erro: 'Convite não encontrado. Confira o link recebido.' });
  const { grupo, individual } = achou;

  const prazo = await prazoEncerrado(db, grupo.evento_id);
  if (prazo.encerrado) return jsonResponse({ erro: 'O prazo para confirmar terminou. Se precisar mudar algo, fale com quem enviou o convite.' });

  // quem pode ser alterado por este código: o grupo inteiro ou só a pessoa do link individual
  const { results: doGrupo } = individual
    ? { results: [individual] }
    : await db.prepare('SELECT id, nome, tipo, cpf FROM convidados WHERE codigo_grupo = ?').bind(grupo.codigo).all();
  const permitidos = new Map(doGrupo.map((c) => [c.id, c]));

  // formato atual: respostas [{ id, resposta }]; o formato antigo (convidados [{ nome, confirmado }]) ainda é entendido
  let respostas = Array.isArray(payload.respostas) ? payload.respostas : [];
  if (!respostas.length && Array.isArray(payload.convidados)) {
    const porNome = new Map(doGrupo.map((c) => [String(c.nome).trim().toLowerCase(), c.id]));
    respostas = payload.convidados.map((c) => ({ id: porNome.get(String(c.nome || '').trim().toLowerCase()), resposta: c.confirmado ? 'sim' : 'nao' }));
  }
  const validas = respostas.filter((r) => permitidos.has(Number(r.id)) && RESPOSTAS.includes(r.resposta));
  if (!validas.length) return jsonResponse({ erro: 'Escolha uma resposta para cada pessoa.' });

  // Portaria: quem vai informa nome completo e CPF (adulto); o carro vale para todos que vão por este link. Quem não vai (ou não
  // sabe) tem esses dados apagados. Um CPF em branco mantém o que já estava guardado (o formulário só mostra o CPF mascarado).
  const dadosPortaria = [];
  const portaria = await configPortaria(db, grupo.evento_id);
  if (portaria.ativa) {
    const vao = validas.filter((r) => r.resposta === 'sim');
    let carro = null;
    if (portaria.veiculo && vao.length) {
      const v = payload.veiculo || {};
      carro = { vai: v.vai === true ? true : v.vai === false ? false : undefined, placa: PORTARIA.normalizarPlaca(v.placa), modelo: PORTARIA.limparModelo(v.modelo) };
      const problema = PORTARIA.problemaVeiculo(carro);
      if (problema) return jsonResponse({ erro: problema });
    }
    for (const r of validas) {
      const atual = permitidos.get(Number(r.id));
      if (r.resposta !== 'sim') {
        dadosPortaria.push(db.prepare('UPDATE convidados SET nome_documento = NULL, cpf = NULL, veiculo = NULL, veiculo_placa = NULL, veiculo_modelo = NULL WHERE id = ?').bind(Number(r.id)));
        continue;
      }
      const pessoa = { nome: atual.nome, tipo: atual.tipo, nomeDocumento: PORTARIA.limparNome(r.nomeDocumento), cpf: PORTARIA.digitos(r.cpf), temCpf: !!atual.cpf };
      const problema = PORTARIA.problemaPessoa(pessoa);
      if (problema) return jsonResponse({ erro: problema });
      const cpf = pessoa.cpf || atual.cpf || null;
      dadosPortaria.push(db.prepare('UPDATE convidados SET nome_documento = ?, cpf = ?, veiculo = ?, veiculo_placa = ?, veiculo_modelo = ? WHERE id = ?')
        .bind(pessoa.nomeDocumento, cpf, carro ? (carro.vai ? 'carro' : 'sem') : null, carro && carro.vai ? carro.placa : null, carro && carro.vai ? carro.modelo : null, Number(r.id)));
    }
  }

  // tudo numa só gravação: ou o grupo inteiro é atualizado ou nada muda (nenhuma pessoa fica com a resposta nova e outra com a antiga)
  await db.batch([
    ...validas.map((r) => gravarResposta(db, r.id, r.resposta)),
    ...dadosPortaria,
    db.prepare('UPDATE grupos SET responsavel = ?, contato_responsavel = ?, data_confirmacao = ? WHERE codigo = ?')
      .bind(payload.responsavel || '', payload.contatoResponsavel || '', new Date().toISOString(), grupo.codigo),
  ]);

  await recalcularStatusGrupo(db, grupo.codigo);
  return jsonResponse({ ok: true });
}
