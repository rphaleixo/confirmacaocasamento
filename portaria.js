// Dados para a portaria: locais com entrada controlada (quartel, condomínio, clube) pedem o nome completo e o CPF de cada
// pessoa e a placa do carro. FONTE ÚNICA da regra: o convite (navegador), o painel e o servidor (functions/api/rsvp.js)
// usam este mesmo arquivo, e os testes (testes/portaria.test.mjs) também.
//
// Configuração do evento (conteúdo):
//   rsvp.portaria          '1' liga (desligado por padrão)
//   rsvp.portaria_veiculo  pergunta o carro; ligado por padrão quando a portaria está ligada ('0' desliga)
//   rsvp.portaria_titulo / rsvp.portaria_texto   o aviso que aparece na confirmação
//
// Quem precisa informar: só quem respondeu "Vai". Nome completo é obrigatório para todos que vão; CPF é obrigatório para
// adultos e opcional para crianças. Quem passa a "Não vai" ou "Não sei" tem nome completo, CPF e carro apagados.
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.PORTARIA = api;
})(typeof self !== 'undefined' ? self : this, function () {
  var TITULO_PADRAO = 'Importante para a entrada';
  var TEXTO_PADRAO = 'A entrada no local é controlada. Para a autorização de acesso, informe o nome completo (como está no documento) e o CPF de cada pessoa que vai, e a placa e o modelo do carro. Só entra quem estiver na lista.';

  function ativa(conteudo) { return !!conteudo && String(conteudo['rsvp.portaria'] || '') === '1'; }
  function perguntaVeiculo(conteudo) { return ativa(conteudo) && String(conteudo['rsvp.portaria_veiculo'] || '') !== '0'; }

  function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

  // CPF: 11 dígitos, não todos iguais, com os dois dígitos verificadores certos
  function cpfValido(v) {
    var d = digitos(v);
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    for (var t = 9; t < 11; t++) {
      var soma = 0;
      for (var i = 0; i < t; i++) soma += Number(d.charAt(i)) * (t + 1 - i);
      var dv = (soma * 10) % 11 % 10;
      if (dv !== Number(d.charAt(t))) return false;
    }
    return true;
  }
  // 000.000.000-00 (enquanto digita, formata só o que já tem)
  function formatarCpf(v) {
    var d = digitos(v).slice(0, 11);
    if (d.length <= 3) return d;
    if (d.length <= 6) return d.slice(0, 3) + '.' + d.slice(3);
    if (d.length <= 9) return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6);
    return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-' + d.slice(9);
  }
  // só os 6 dígitos do meio aparecem: quem abre o link do convite não vê o CPF inteiro
  function mascararCpf(v) {
    var d = digitos(v);
    if (d.length !== 11) return '';
    return '•••.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-••';
  }

  // Placa: modelo antigo (ABC1234) ou Mercosul (ABC1D23). Aceita traço e espaço ao digitar.
  function normalizarPlaca(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7); }
  function placaValida(v) { return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(normalizarPlaca(v)); }
  function formatarPlaca(v) {
    var p = normalizarPlaca(v);
    return /^[A-Z]{3}[0-9]{4}$/.test(p) ? p.slice(0, 3) + '-' + p.slice(3) : p;
  }

  // Nome completo: ao menos nome e sobrenome, com letras; sem espaços repetidos
  function limparNome(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 120); }
  function nomeCompletoValido(v) {
    var partes = limparNome(v).split(' ').filter(function (p) { return /\p{L}/u.test(p); });
    return partes.length >= 2 && limparNome(v).length >= 5;
  }
  function limparModelo(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 40); }
  function modeloValido(v) { return limparModelo(v).length >= 2; }

  // Confere os dados de uma pessoa que vai. p = { nome, tipo, nomeDocumento, cpf, temCpf } (temCpf: já há um CPF guardado
  // e o campo veio em branco, isto é, a pessoa quer manter o que já informou). Devolve a mensagem do primeiro problema ou ''.
  function problemaPessoa(p) {
    var quem = limparNome(p.nome) || 'esta pessoa';
    if (!nomeCompletoValido(p.nomeDocumento)) return 'Escreva o nome completo de ' + quem + ', como está no documento.';
    var d = digitos(p.cpf);
    if (d) return cpfValido(d) ? '' : 'O CPF de ' + quem + ' não confere. Confira os números.';
    if (p.temCpf || p.tipo === 'crianca') return '';
    return 'Falta o CPF de ' + quem + '.';
  }
  // v = { vai: true | false, placa, modelo }
  function problemaVeiculo(v) {
    if (!v || (v.vai !== true && v.vai !== false)) return 'Diga se vocês vão de carro.';
    if (!v.vai) return '';
    if (!placaValida(v.placa)) return 'Confira a placa do carro (ex.: ABC1D23 ou ABC-1234).';
    if (!modeloValido(v.modelo)) return 'Escreva o modelo e a cor do carro (ex.: Onix branco).';
    return '';
  }

  return {
    TITULO_PADRAO: TITULO_PADRAO, TEXTO_PADRAO: TEXTO_PADRAO, ativa: ativa, perguntaVeiculo: perguntaVeiculo,
    digitos: digitos, cpfValido: cpfValido, formatarCpf: formatarCpf, mascararCpf: mascararCpf,
    normalizarPlaca: normalizarPlaca, placaValida: placaValida, formatarPlaca: formatarPlaca,
    limparNome: limparNome, nomeCompletoValido: nomeCompletoValido, limparModelo: limparModelo, modeloValido: modeloValido,
    problemaPessoa: problemaPessoa, problemaVeiculo: problemaVeiculo,
  };
});
