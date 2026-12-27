import { jsonResponse, resolverEvento, eventoNaoEncontrado } from '../../_lib.js';
import { TIPOS, tipoDe } from '../../_tipos.js';

const META_PADRAO = '150';
const MENSAGEM_PADRAO =
  'Oi {nome}! Poderia confirmar sua presença no nosso casamento através deste link? {link} 💛';

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const evento = await resolverEvento(db, request);
  if (!evento) return eventoNaoEncontrado();

  const { results: convidados } = await db
    .prepare(
      `SELECT c.id, c.nome, c.telefone, c.confirmado, c.tipo, c.resposta, c.como_chamar AS comoChamar, c.tratamento, c.codigo_individual AS codigoIndividual, c.aberto_em AS abertoEm, c.codigo_grupo AS codigoGrupo,
              c.nome_documento AS nomeDocumento, c.cpf, c.veiculo, c.veiculo_placa AS veiculoPlaca, c.veiculo_modelo AS veiculoModelo,
              g.nome_grupo AS grupo, g.status_abertura AS statusAbertura, g.data_abertura AS dataAbertura,
              g.status_confirmacao AS statusConfirmacao, g.data_confirmacao AS dataConfirmacao,
              g.responsavel AS responsavel, g.contato_responsavel AS contatoResponsavel
       FROM convidados c JOIN grupos g ON g.codigo = c.codigo_grupo
       WHERE g.evento_id = ?
       ORDER BY g.nome_grupo, c.id`
    )
    .bind(evento.id)
    .all();

  const config = await db
    .prepare("SELECT chave, valor FROM conteudo WHERE evento_id = ? AND chave IN ('config.meta_convidados', 'config.mensagem_template', 'config.mensagem_lembrete', 'config.mensagem_contagem')")
    .bind(evento.id)
    .all();
  const configMap = {};
  config.results.forEach((r) => { configMap[r.chave] = r.valor; });
  const metaConvidados = Number(configMap['config.meta_convidados']) || Number(META_PADRAO);
  const mensagemTemplate = configMap['config.mensagem_template'] || TIPOS[tipoDe(evento.tipo)].mensagemPadrao || MENSAGEM_PADRAO;

  const totalCadastrados = convidados.length;
  const adultosConfirmados = convidados.filter((c) => c.tipo === 'adulto' && c.confirmado === 1).length;
  const criancasConfirmadas = convidados.filter((c) => c.tipo === 'crianca' && c.confirmado === 1).length;
  const totalConfirmados = adultosConfirmados + criancasConfirmadas;
  const talvez = convidados.filter((c) => c.resposta === 'nao_sei').length;
  const percentualOcupacao = metaConvidados > 0 ? Math.round((adultosConfirmados / metaConvidados) * 1000) / 10 : 0;

  return jsonResponse({
    metaConvidados,
    mensagemTemplate,
    mensagemLembrete: configMap['config.mensagem_lembrete'] || '',
    mensagemContagem: configMap['config.mensagem_contagem'] || '', // vazio = texto sugerido pelo painel
    totalCadastrados,
    totalConfirmados,
    adultosConfirmados,
    criancasConfirmadas,
    percentualOcupacao,
    talvez,
    convidados: convidados.map((c) => ({
      id: c.id,
      nome: c.nome,
      telefone: c.telefone,
      tipo: c.tipo,
      confirmado: c.confirmado === 1,
      resposta: c.resposta || null,
      comoChamar: c.comoChamar || '',
      tratamento: c.tratamento || '',
      codigoIndividual: c.codigoIndividual || '',
      abertoEm: c.abertoEm || '',
      grupo: c.grupo,
      codigoGrupo: c.codigoGrupo,
      statusAbertura: c.statusAbertura,
      dataAbertura: c.dataAbertura,
      statusConfirmacao: c.statusConfirmacao,
      dataConfirmacao: c.dataConfirmacao,
      responsavel: c.responsavel,
      contatoResponsavel: c.contatoResponsavel,
      // dados para a portaria: só o anfitrião vê (esta rota exige o login do painel)
      nomeDocumento: c.nomeDocumento || '',
      cpf: c.cpf || '',
      veiculo: c.veiculo || '',
      veiculoPlaca: c.veiculoPlaca || '',
      veiculoModelo: c.veiculoModelo || '',
    })),
  });
}
