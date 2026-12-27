// Testes da regra dos dados para a portaria (portaria.js). Não precisam de servidor nem de navegador:
//   node --test testes/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const P = createRequire(import.meta.url)('../portaria.js');

test('CPF: dígitos verificadores, formatação e máscara', () => {
  assert.equal(P.cpfValido('529.982.247-25'), true);
  assert.equal(P.cpfValido('52998224725'), true);
  assert.equal(P.cpfValido('529.982.247-24'), false, 'último dígito errado');
  assert.equal(P.cpfValido('111.111.111-11'), false, 'todos iguais');
  assert.equal(P.cpfValido('5299822472'), false, 'curto demais');
  assert.equal(P.formatarCpf('52998224725'), '529.982.247-25');
  assert.equal(P.formatarCpf('5299'), '529.9');
  assert.equal(P.mascararCpf('52998224725'), '•••.982.247-••');
  assert.equal(P.mascararCpf('123'), '');
});

test('placa: modelo antigo e Mercosul', () => {
  assert.equal(P.placaValida('abc-1234'), true);
  assert.equal(P.placaValida('ABC1D23'), true);
  assert.equal(P.placaValida('AB1234'), false);
  assert.equal(P.placaValida('ABCD123'), false);
  assert.equal(P.formatarPlaca('abc1234'), 'ABC-1234');
  assert.equal(P.formatarPlaca('abc 1d23'), 'ABC1D23');
});

test('nome completo: nome e sobrenome', () => {
  assert.equal(P.nomeCompletoValido('Maria'), false);
  assert.equal(P.nomeCompletoValido('Maria   da Silva'), true);
  assert.equal(P.nomeCompletoValido('Jo Sá'), true);
  assert.equal(P.nomeCompletoValido('12 34'), false, 'só números não é nome');
  assert.equal(P.limparNome('  Ana   Paula  '), 'Ana Paula');
});

test('pessoa que vai: nome sempre; CPF obrigatório para adulto, opcional para criança, e pode manter o já informado', () => {
  const adulto = { nome: 'Ana', tipo: 'adulto', nomeDocumento: 'Ana Souza', cpf: '' };
  assert.match(P.problemaPessoa(adulto), /Falta o CPF de Ana/);
  assert.equal(P.problemaPessoa({ ...adulto, cpf: '529.982.247-25' }), '');
  assert.match(P.problemaPessoa({ ...adulto, cpf: '529.982.247-24' }), /não confere/);
  assert.equal(P.problemaPessoa({ ...adulto, temCpf: true }), '', 'campo em branco mantém o CPF já guardado');
  assert.equal(P.problemaPessoa({ nome: 'Bia', tipo: 'crianca', nomeDocumento: 'Bia Souza', cpf: '' }), '');
  assert.match(P.problemaPessoa({ ...adulto, nomeDocumento: 'Ana', cpf: '529.982.247-25' }), /nome completo de Ana/);
});

test('carro: precisa dizer se vai de carro; indo, placa e modelo', () => {
  assert.match(P.problemaVeiculo({}), /vão de carro/);
  assert.equal(P.problemaVeiculo({ vai: false }), '');
  assert.match(P.problemaVeiculo({ vai: true, placa: 'XX', modelo: 'Onix' }), /placa/);
  assert.match(P.problemaVeiculo({ vai: true, placa: 'ABC1D23', modelo: '' }), /modelo/);
  assert.equal(P.problemaVeiculo({ vai: true, placa: 'ABC1D23', modelo: 'Onix branco' }), '');
});

test('configuração: desligada por padrão; o carro vem junto, a não ser que seja desligado', () => {
  assert.equal(P.ativa({}), false);
  assert.equal(P.ativa({ 'rsvp.portaria': '1' }), true);
  assert.equal(P.perguntaVeiculo({ 'rsvp.portaria': '1' }), true);
  assert.equal(P.perguntaVeiculo({ 'rsvp.portaria': '1', 'rsvp.portaria_veiculo': '0' }), false);
  assert.equal(P.perguntaVeiculo({ 'rsvp.portaria_veiculo': '1' }), false, 'sem a portaria ligada, não pergunta o carro');
});
