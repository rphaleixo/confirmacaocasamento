// Teste dos DADOS PARA A PORTARIA (entrada controlada): servidor e navegador.
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/portaria.mjs [http://localhost:8799]
// Só roda em localhost: ele CRIA eventos de teste (a API não apaga eventos).
import { createRequire } from 'node:module';
const BASE = process.argv[2] || 'http://localhost:8799';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Recusado: este teste só roda contra localhost.'); process.exit(2); }
const USER = process.env.ADMIN_USER || 'mestre', PASS = process.env.ADMIN_PASSWORD || 'senha123';
const AUTH = 'Basic ' + Buffer.from(USER + ':' + PASS).toString('base64');
const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

const resultados = [];
const verificar = (cenario, esperado, obtido) => resultados.push({ cenario, esperado, obtido, ok: JSON.stringify(esperado) === JSON.stringify(obtido) });
async function api(metodo, caminho, corpo, slug, auth = true) {
  const url = BASE + caminho + (slug ? (caminho.includes('?') ? '&' : '?') + 'e=' + slug : '');
  const r = await fetch(url, { method: metodo, headers: Object.assign({ 'content-type': 'application/json' }, auth ? { Authorization: AUTH } : {}), body: corpo ? JSON.stringify(corpo) : undefined });
  const texto = await r.text();
  let j; try { j = JSON.parse(texto); } catch (e) { j = { _texto: texto.slice(0, 200) }; }
  return Object.assign(Array.isArray(j) ? [] : {}, j, { _http: r.status, _bruto: texto });
}
const sufixo = Math.random().toString(36).slice(2, 7);
const CPF_A = '52998224725', CPF_B = '11144477735', CPF_C = '12345678909', CPF_D = '98765432100';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  // ---------- evento de teste com um grupo: dois adultos e uma criança ----------
  const slug = 'portaria-' + sufixo;
  await api('POST', '/api/admin/eventos', { nome: 'Portaria ' + sufixo, slug, tipo: 'aniversario', nomes: { primeiro: 'Lady' } });
  await api('POST', '/api/admin/conteudo', { 'hero.data_iso': '2031-01-09T11:00:00-03:00' }, slug);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const g = await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Teste' }, slug);
  for (const [nome, tipo] of [['Ana Souza', 'adulto'], ['Beto', 'adulto'], ['Caio Souza', 'crianca']]) await api('POST', '/api/admin/convidados', { nome, codigoGrupo: g.codigo, tipo }, slug);
  const painel = async () => (await api('GET', '/api/admin/painel', null, slug)).convidados;
  const ids = Object.fromEntries((await painel()).map((c) => [c.nome, c.id]));
  const rsvpGet = () => api('GET', '/api/rsvp?c=' + g.codigo, null, slug, false);
  const rsvpPost = (corpo) => api('POST', '/api/rsvp', Object.assign({ codigo: g.codigo, responsavel: 'Ana', contatoResponsavel: '21999990000' }, corpo), slug, false);
  const todosVao = (extra) => [
    Object.assign({ id: ids['Ana Souza'], resposta: 'sim', nomeDocumento: 'Ana Maria Souza', cpf: CPF_A }, extra && extra.ana),
    Object.assign({ id: ids['Beto'], resposta: 'sim', nomeDocumento: 'Roberto Lima', cpf: CPF_B }, extra && extra.beto),
    Object.assign({ id: ids['Caio Souza'], resposta: 'sim', nomeDocumento: 'Caio Souza', cpf: '' }, extra && extra.caio),
  ];

  // ---------- desligada: nada muda ----------
  const g0 = await rsvpGet();
  verificar('K1 portaria desligada (padrão): a confirmação não pede nem devolve dados da portaria', { portaria: null, temCampo: false },
    { portaria: g0.portaria, temCampo: g0.convidados.some((c) => 'temCpf' in c) });
  verificar('K1b desligada: confirmar sem CPF funciona como antes', true, !!(await rsvpPost({ respostas: [{ id: ids['Ana Souza'], resposta: 'sim' }] })).ok);

  // ---------- ligada ----------
  await api('POST', '/api/admin/conteudo', { 'rsvp.portaria': '1' }, slug);
  const g1 = await rsvpGet();
  verificar('K2 ligada: a confirmação diz que a portaria está ligada e pergunta o carro', { veiculo: true, temCpf: false }, { veiculo: g1.portaria && g1.portaria.veiculo, temCpf: g1.convidados[0].temCpf });
  const carro = { vai: true, placa: 'abc-1d23', modelo: 'Onix branco' };
  verificar('K3 adulto que vai sem CPF é recusado', true, /Falta o CPF de Beto/.test((await rsvpPost({ respostas: todosVao({ beto: { cpf: '' } }), veiculo: carro })).erro || ''));
  verificar('K4 CPF com dígito errado é recusado', true, /não confere/.test((await rsvpPost({ respostas: todosVao({ ana: { cpf: '52998224724' } }), veiculo: carro })).erro || ''));
  verificar('K4b nome sem sobrenome é recusado', true, /nome completo/.test((await rsvpPost({ respostas: todosVao({ beto: { nomeDocumento: 'Beto' } }), veiculo: carro })).erro || ''));
  verificar('K5 sem dizer se vai de carro é recusado', true, /de carro/.test((await rsvpPost({ respostas: todosVao() })).erro || ''));
  verificar('K5b placa inválida é recusada', true, /placa/.test((await rsvpPost({ respostas: todosVao(), veiculo: { vai: true, placa: 'XX12', modelo: 'Onix' } })).erro || ''));
  const recusada = (await painel()).find((c) => c.id === ids['Beto']);
  verificar('K5c uma confirmação recusada não grava nada (nem resposta, nem dados)', { resposta: null, cpf: '' }, { resposta: recusada.resposta, cpf: recusada.cpf });

  verificar('K6 dados completos são aceitos (criança sem CPF)', true, !!(await rsvpPost({ respostas: todosVao(), veiculo: carro })).ok);
  const g2 = await rsvpGet();
  const ana = g2.convidados.find((c) => c.id === ids['Ana Souza']);
  verificar('K7 quem abre o link vê o CPF só mascarado; o CPF inteiro não sai na resposta', { mascara: '•••.982.247-••', temCpf: true, inteiroNaResposta: false, nome: 'Ana Maria Souza', carro: { vai: true, placa: 'ABC1D23', modelo: 'Onix branco' } },
    { mascara: ana.cpfMascarado, temCpf: ana.temCpf, inteiroNaResposta: g2._bruto.includes(CPF_A) || g2._bruto.includes('529.982.247-25'), nome: ana.nomeDocumento, carro: g2.portaria.carro });
  const p1 = await painel();
  const pAna = p1.find((c) => c.id === ids['Ana Souza']), pCaio = p1.find((c) => c.id === ids['Caio Souza']);
  verificar('K8 o anfitrião vê os dados completos no painel', { cpf: CPF_A, nome: 'Ana Maria Souza', veiculo: 'carro', placa: 'ABC1D23', modelo: 'Onix branco', cpfCrianca: '' },
    { cpf: pAna.cpf, nome: pAna.nomeDocumento, veiculo: pAna.veiculo, placa: pAna.veiculoPlaca, modelo: pAna.veiculoModelo, cpfCrianca: pCaio.cpf });
  verificar('K8b sem login, o painel não abre', 401, (await api('GET', '/api/admin/painel', null, slug, false))._http);

  // alterar a resposta deixando o CPF em branco mantém o que já estava
  verificar('K9 reenviar com o CPF em branco mantém o CPF já informado', true, !!(await rsvpPost({ respostas: todosVao({ ana: { cpf: '' }, beto: { cpf: '' } }), veiculo: { vai: false } })).ok);
  const p2 = await painel();
  verificar('K9b o CPF continua guardado e o carro vira "sem carro"', { cpf: CPF_A, veiculo: 'sem', placa: '' }, { cpf: p2.find((c) => c.id === ids['Ana Souza']).cpf, veiculo: p2.find((c) => c.id === ids['Ana Souza']).veiculo, placa: p2.find((c) => c.id === ids['Ana Souza']).veiculoPlaca });
  // quem desiste perde os dados
  await rsvpPost({ respostas: [{ id: ids['Beto'], resposta: 'nao' }, ...todosVao({ ana: { cpf: '' } }).filter((r) => r.id !== ids['Beto'])], veiculo: { vai: false } });
  const pBeto = (await painel()).find((c) => c.id === ids['Beto']);
  verificar('K10 quem passa a "Não vai" tem nome do documento, CPF e carro apagados', { cpf: '', nome: '', veiculo: '' }, { cpf: pBeto.cpf, nome: pBeto.nomeDocumento, veiculo: pBeto.veiculo });

  // correção pelo anfitrião
  verificar('K11 o anfitrião não grava CPF inválido', 400, (await api('PATCH', '/api/admin/convidados', { id: ids['Beto'], cpf: '123' }, slug))._http);
  await api('PATCH', '/api/admin/convidados', { id: ids['Beto'], nomeDocumento: 'Roberto  Lima', cpf: '111.444.777-35' }, slug);
  const pBeto2 = (await painel()).find((c) => c.id === ids['Beto']);
  verificar('K11b o anfitrião corrige nome do documento e CPF', { cpf: CPF_B, nome: 'Roberto Lima' }, { cpf: pBeto2.cpf, nome: pBeto2.nomeDocumento });

  // ---------- navegador: o formulário do convite ----------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  // grupo novo, sem resposta, para o formulário abrir vazio
  const g2b = await api('POST', '/api/admin/grupos', { nomeGrupo: 'Casal Teste' }, slug);
  for (const nome of ['Dora Lima', 'Enzo Lima']) await api('POST', '/api/admin/convidados', { nome, codigoGrupo: g2b.codigo, tipo: 'adulto' }, slug);
  await page.goto(BASE + '/e/' + slug + '/?c=' + g2b.codigo); await page.waitForTimeout(3000);
  let posts = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/rsvp/.test(r.url())) posts++; });
  verificar('K12 o convite mostra o aviso da portaria; os campos de nome e CPF só aparecem para quem vai',
    { aviso: true, camposAntes: 0, carroAntes: false },
    { aviso: await page.isVisible('#rsvpPortaria'), camposAntes: await page.locator('.rsvp-docs:visible').count(), carroAntes: await page.isVisible('#rsvpCarro') });
  await page.click('#rsvpTodos'); await page.waitForTimeout(300);
  verificar('K12b ao marcar "Todos vão" aparecem nome completo (já com o nome cadastrado) e CPF de cada um, e a pergunta do carro',
    { campos: 2, nome: 'Dora Lima', carro: true }, { campos: await page.locator('.rsvp-docs:visible').count(), nome: await page.inputValue('.rsvp-docs input[id^="rsvpDocNome-"]'), carro: await page.isVisible('#rsvpCarro') });
  await page.fill('#rsvpResponsavel', 'Dora'); await page.fill('#rsvpContato', '21999990000');
  await page.click('#rsvpSubmitBtn'); await page.waitForTimeout(700);
  verificar('K13 sem CPF e sem dizer do carro, o convite avisa em cada campo e não envia nada', { posts: 0, erroCpf: true, erroCarro: true, conferencia: false },
    { posts, erroCpf: await page.locator('[id^="rsvpDocCpf-"][id$="-erro"]:visible').count() === 2, erroCarro: await page.isVisible('#rsvpCarroErro'), conferencia: await page.isVisible('#rsvpNinguem') });
  const cpfs = page.locator('input[id^="rsvpDocCpf-"]');
  await cpfs.nth(0).fill(CPF_C); await cpfs.nth(1).fill(CPF_D); // CPFs diferentes dos de Ana e Beto: o painel avisa CPF repetido
  verificar('K13b o CPF é formatado enquanto digita', '123.456.789-09', await cpfs.nth(0).inputValue());
  await page.check('input[name="rsvp-carro"][value="sim"]'); await page.fill('#rsvpPlaca', 'abc1d23'); await page.fill('#rsvpModelo', 'Kwid prata');
  await page.click('#rsvpSubmitBtn'); await page.waitForTimeout(600);
  verificar('K14 a conferência diz o que vai para a portaria, sem mostrar o CPF', { conferencia: true, nota: true, semCpf: true },
    await page.evaluate(() => { const t = document.getElementById('rsvpNinguem').innerText; return { conferencia: !document.getElementById('rsvpNinguem').hidden, nota: /Para a portaria: nome completo e CPF de 2 pessoas; carro ABC1D23 \(Kwid prata\)/.test(t), semCpf: !/982|444/.test(t) }; }));
  await page.click('#rsvpNinguemEnviar'); await page.waitForTimeout(1500);
  verificar('K15 enviado: a tela de sucesso confirma os dados da portaria', { posts: 1, sucesso: true, linha: true },
    { posts, sucesso: await page.isVisible('#rsvpSucesso'), linha: /Para a portaria: nome completo e CPF recebidos; carro ABC1D23/.test(await page.textContent('#rsvpPortariaOk')) });
  const pDora = (await painel()).find((c) => c.nome === 'Dora Lima');
  verificar('K15b o que foi digitado chegou ao painel', { cpf: CPF_C, placa: 'ABC1D23', modelo: 'Kwid prata' }, { cpf: pDora.cpf, placa: pDora.veiculoPlaca, modelo: pDora.veiculoModelo });
  // abrir de novo: o resumo aparece; "Alterar" mostra o CPF mascarado como já informado
  await page.reload(); await page.waitForTimeout(2500);
  await page.click('#rsvpAlterar'); await page.waitForTimeout(500);
  verificar('K16 ao alterar a resposta, o CPF aparece só como "já informado", mascarado', { vazio: '', dica: true },
    { vazio: await cpfs.nth(0).inputValue(), dica: /Já informado: •••\.456\.789-••/.test(await cpfs.nth(0).getAttribute('placeholder')) });
  const lateral = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  verificar('K16b o formulário cabe em 390 px sem rolagem lateral', false, lateral);

  // ---------- painel: lista da portaria ----------
  const adm = await browser.newContext({ viewport: { width: 1366, height: 800 }, acceptDownloads: true });
  await adm.addInitScript((a) => { sessionStorage.setItem('rsvp-acesso:master', a); }, AUTH);
  const pa = await adm.newPage();
  pa.on('pageerror', (e) => erros.push('painel: ' + e.message));
  await api('POST', '/api/admin/publicacao', { assistente: { passo: 'fim', concluido: true } }, slug);
  await pa.goto(BASE + '/admin/?e=' + slug + '#respostas'); await pa.waitForTimeout(3000);
  verificar('K17 Respostas mostra o botão "Lista da portaria" e o resumo do que falta', { botao: true, resumo: true },
    { botao: await pa.isVisible('#rs-portaria'), resumo: /Lista da portaria: 4 pessoas confirmadas, todas com os dados completos/.test(await pa.textContent('#rs-portaria-resumo')) }); // Ana, Caio, Dora e Enzo (Beto não vai)
  const [baixado] = await Promise.all([pa.waitForEvent('download'), pa.click('#rs-portaria')]);
  const csv = await (await import('node:fs')).promises.readFile(await baixado.path(), 'utf8');
  verificar('K18 a lista da portaria tem só quem vai, com nome do documento, CPF formatado e carro', { cabecalho: true, ana: true, dora: true, semEnzoDuplicado: true, semNaoVai: true },
    { cabecalho: csv.includes('Nome completo (documento)'), ana: csv.includes('"Ana Maria Souza","529.982.247-25"'), dora: /"Dora Lima","123\.456\.789-09".*"sim","ABC1D23","Kwid prata"/.test(csv), semEnzoDuplicado: (csv.match(/Enzo Lima/g) || []).length === 2, semNaoVai: !csv.includes('Roberto Lima') });
  await adm.close(); await ctx.close();
  if (erros.length) resultados.push({ cenario: 'K19 erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
} catch (e) {
  resultados.push({ cenario: 'ERRO NO TESTE', esperado: 'sem exceção', obtido: String((e && e.message) || e).split('\n')[0], ok: false });
} finally { await browser.close(); }

let falhas = 0;
for (const r of resultados) {
  console.log((r.ok ? 'APROVADO ' : 'REPROVADO') + ' ' + r.cenario);
  if (!r.ok) { falhas++; console.log('    esperado: ' + JSON.stringify(r.esperado)); console.log('    obtido:   ' + JSON.stringify(r.obtido)); }
}
console.log('\n' + (resultados.length - falhas) + ' de ' + resultados.length + ' aprovados');
process.exit(falhas ? 1 : 0);
