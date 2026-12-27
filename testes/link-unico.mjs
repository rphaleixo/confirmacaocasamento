// Teste do LINK ÚNICO (todos confirmam pelo mesmo endereço do evento): servidor e navegador.
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/link-unico.mjs [http://localhost:8799]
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
const CPF_A = '52998224725', CPF_B = '11144477735';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  const slug = 'unico-' + sufixo;
  await api('POST', '/api/admin/eventos', { nome: 'Link único ' + sufixo, slug, tipo: 'aniversario', nomes: { primeiro: 'Lady' } });
  await api('POST', '/api/admin/conteudo', { 'hero.data_iso': '2031-01-09T11:00:00-03:00', 'hero.data_display': '9 de janeiro de 2031', 'mapa.local_nome': 'Forte Teste', 'rsvp.portaria': '1' }, slug);
  await api('POST', '/api/admin/publicacao', { assistente: { passo: 'convidar', concluido: true } }, slug);
  const inscrever = (corpo) => api('POST', '/api/inscricao', corpo, slug, false);
  const valido = { responsavel: 'Maria Souza', contatoResponsavel: '(21) 99999-0000', pessoas: [{ nome: 'Maria Souza', tipo: 'adulto', resposta: 'sim', cpf: CPF_A }, { nome: 'Joao Souza', tipo: 'crianca', resposta: 'sim', cpf: '' }], veiculo: { vai: true, placa: 'abc1d23', modelo: 'Onix branco' } };

  // ---------- regras do servidor ----------
  verificar('L1 com o link pessoal (padrão), a confirmação pelo link único é recusada', 403, (await inscrever(valido))._http);
  await api('POST', '/api/admin/conteudo', { 'rsvp.modo': 'link_unico' }, slug);
  verificar('L2 convite ainda não publicado: recusa', 403, (await inscrever(valido))._http);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const c0 = await api('GET', '/api/conteudo?e=' + slug, null, null, false);
  verificar('L3 no link único, quem abre o endereço sem código vê o convite inteiro (data e local)', { restrito: undefined, data: '2031-01-09T11:00:00-03:00', local: 'Forte Teste' }, { restrito: c0._restrito, data: c0['hero.data_iso'], local: c0['mapa.local_nome'] });
  verificar('L4 adulto que vai sem CPF é recusado', true, /Falta o CPF de Maria/.test((await inscrever({ ...valido, pessoas: [{ nome: 'Maria Souza', tipo: 'adulto', resposta: 'sim', cpf: '' }] })).erro || ''));
  verificar('L4b nome sem sobrenome de quem vai é recusado (a portaria pede o nome completo)', true, /nome completo de Maria/.test((await inscrever({ ...valido, pessoas: [{ nome: 'Maria', tipo: 'adulto', resposta: 'sim', cpf: CPF_A }] })).erro || ''));
  verificar('L4c sem WhatsApp de quem responde é recusado', true, /WhatsApp/.test((await inscrever({ ...valido, contatoResponsavel: '123' })).erro || ''));
  verificar('L4d mais de 12 pessoas de uma vez é recusado', true, /no máximo 12/.test((await inscrever({ ...valido, pessoas: Array.from({ length: 13 }, (_, i) => ({ nome: 'Pessoa ' + i, tipo: 'adulto', resposta: 'nao' })) })).erro || ''));
  const antes = (await api('GET', '/api/admin/painel', null, slug)).convidados.length;
  verificar('L4e envios recusados não criam nada', 0, antes);
  const ok1 = await inscrever(valido);
  verificar('L5 envio completo é aceito e devolve um código longo (24 caracteres, impossível de adivinhar)', { ok: true, temCodigo: true }, { ok: !!ok1.ok, temCodigo: /^[A-Z0-9]{24}$/.test(ok1.codigo || '') });
  const pn = (await api('GET', '/api/admin/painel', null, slug)).convidados;
  const maria = pn.find((c) => c.nome === 'Maria Souza'), joao = pn.find((c) => c.nome === 'Joao Souza');
  verificar('L6 o grupo aparece no painel com o nome de quem respondeu, as respostas e os dados da portaria',
    { grupo: 'Maria Souza', codigo: ok1.codigo, situacao: 'Confirmado', maria: { resposta: 'sim', cpf: CPF_A, doc: 'Maria Souza', tel: '(21) 99999-0000', placa: 'ABC1D23' }, joao: { tipo: 'crianca', cpf: '', tel: '' } },
    { grupo: maria.grupo, codigo: maria.codigoGrupo, situacao: maria.statusConfirmacao, maria: { resposta: maria.resposta, cpf: maria.cpf, doc: maria.nomeDocumento, tel: maria.telefone, placa: maria.veiculoPlaca }, joao: { tipo: joao.tipo, cpf: joao.cpf, tel: joao.telefone } });
  const g = await api('GET', '/api/rsvp?c=' + ok1.codigo, null, slug, false);
  verificar('L7 o código devolvido abre a resposta, com o CPF só mascarado', { pessoas: 2, mascara: '•••.982.247-••', inteiro: false }, { pessoas: g.convidados.length, mascara: g.convidados[0].cpfMascarado, inteiro: g._bruto.includes(CPF_A) });
  const ok2 = await inscrever({ ...valido, pessoas: [{ nome: 'Maria Souza', tipo: 'adulto', resposta: 'sim', cpf: CPF_A }] });
  const g2 = (await api('GET', '/api/admin/painel', null, slug)).convidados.find((c) => c.codigoGrupo === ok2.codigo);
  verificar('L8 a mesma pessoa confirmando de novo vira outro grupo, com número no nome (o painel avisa o CPF repetido)', 'Maria Souza (2)', g2 && g2.grupo);

  // ---------- navegador: o formulário do link único ----------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  await page.goto(BASE + '/e/' + slug + '/'); await page.waitForTimeout(3000);
  verificar('L9 o endereço sem código mostra o formulário (sem o aviso de "falta o link"), com o aviso da portaria e um cartão para escrever o nome',
    { form: true, semCodigo: false, aviso: true, cartoes: 1, adicionar: true, data: true },
    { form: await page.isVisible('#rsvpForm'), semCodigo: await page.isVisible('#rsvpSemCodigo'), aviso: await page.isVisible('#rsvpPortaria'), cartoes: await page.locator('.rsvp-ins').count(), adicionar: await page.isVisible('#rsvpAddPessoa'), data: /9 DE JANEIRO DE 2031/i.test(await page.textContent('#heroData')) });
  let posts = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/inscricao/.test(r.url())) posts++; });
  // tentar enviar vazio
  await page.fill('#rsvpResponsavel', 'Ana Lima'); await page.fill('#rsvpContato', '21988887777');
  await page.click('#rsvpSubmitBtn'); await page.waitForTimeout(500);
  await page.locator('.rsvp-ins').first().locator('xpath=..').locator('input[value="sim"]').check(); await page.waitForTimeout(200);
  await page.click('#rsvpSubmitBtn'); await page.waitForTimeout(600);
  verificar('L10 sem nome, o convite avisa no campo e não envia', { posts: 0, erroNome: true }, { posts, erroNome: await page.locator('[id^="rsvpDocNome-"][id$="-erro"]:visible').count() === 1 });
  const nomes = page.locator('input[id^="rsvpDocNome-"]');
  await nomes.nth(0).fill('Ana Maria Lima');
  await page.fill('input[id^="rsvpDocCpf-"]', CPF_B);
  await page.click('#rsvpAddPessoa'); await page.waitForTimeout(300);
  await nomes.nth(1).fill('Beto Lima');
  await page.locator('.rsvp-ins').nth(1).locator('input[type=checkbox]').check();
  await page.locator('.rsvp-pessoa').nth(1).locator('input[value="sim"]').check(); await page.waitForTimeout(200);
  verificar('L11 a segunda pessoa, criança, pede o CPF como opcional', 'CPF (se tiver)', (await page.locator('.rsvp-pessoa').nth(1).locator('.rsvp-docs label').first().textContent()).trim());
  await page.check('input[name="rsvp-carro"][value="nao"]');
  await page.click('#rsvpSubmitBtn'); await page.waitForTimeout(600);
  verificar('L12 a conferência mostra as duas pessoas antes de enviar', { conferencia: true, nomes: true }, await page.evaluate(() => { const t = document.getElementById('rsvpNinguem').innerText; return { conferencia: !document.getElementById('rsvpNinguem').hidden, nomes: /Ana Maria Lima/.test(t) && /Beto Lima/.test(t) }; }));
  await page.click('#rsvpNinguemEnviar'); await page.waitForTimeout(2500);
  const guardado = await page.evaluate((s) => sessionStorage.getItem('inscricao:' + s), slug);
  const noAparelho = await page.evaluate((s) => localStorage.getItem('inscricao:' + s), slug);
  verificar('L13 enviado: sucesso com o resumo, o link particular com o aviso de não repassar, e o código guardado só nesta aba',
    { posts: 1, sucesso: true, resumo: true, link: true, guardado: true, aviso: true, noAparelho: null },
    { posts, sucesso: await page.isVisible('#rsvpSucesso'), resumo: /Ana Maria Lima · Vai/.test(await page.textContent('#rsvpResumo')) && /Beto Lima · Vai/.test(await page.textContent('#rsvpResumo')),
      link: (await page.textContent('#rsvpLinkProprio')).includes('?c=' + guardado), guardado: /^[A-Z0-9]{24}$/.test(guardado || ''), aviso: /Não repasse este link/.test(await page.textContent('#rsvpLinkProprio')), noAparelho });
  await page.goto(BASE + '/e/' + slug + '/'); await page.waitForTimeout(3000);
  verificar('L14 recarregando a mesma aba, aparece a resposta já enviada', { sucesso: true, form: false, alterar: true },
    { sucesso: await page.isVisible('#rsvpSucesso'), form: await page.isVisible('#rsvpForm'), alterar: await page.isVisible('#rsvpAlterar') });
  await page.click('#rsvpAlterar'); await page.waitForTimeout(400);
  verificar('L14b "Alterar minha resposta" abre as pessoas já cadastradas (sem campo de nome para reescrever)', { pessoas: 2, cartoesDeNome: 0 }, { pessoas: await page.locator('.rsvp-pessoa').count(), cartoesDeNome: await page.locator('.rsvp-ins').count() });
  verificar('L15 o formulário cabe em 390 px sem rolagem lateral', false, await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth));
  // PRIVACIDADE: outra aba ou outro aparelho com o endereço geral nunca vê a resposta de ninguém
  const outraAba = await ctx.newPage();
  await outraAba.goto(BASE + '/e/' + slug + '/'); await outraAba.waitForTimeout(3000);
  const telaOutra = await outraAba.textContent('#rsvp');
  verificar('L15b PRIVACIDADE: outra aba no mesmo aparelho, com o endereço geral, mostra o formulário vazio e nenhum nome enviado',
    { form: true, sucesso: false, nomes: false, saudacao: false },
    { form: await outraAba.isVisible('#rsvpForm'), sucesso: await outraAba.isVisible('#rsvpSucesso'), nomes: /Ana Maria Lima|Beto Lima/.test(telaOutra + await outraAba.textContent('#heroConvite')), saudacao: await outraAba.isVisible('#heroConvite') });
  await outraAba.close();
  const outroCel = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await outroCel.goto(BASE + '/e/' + slug + '/'); await outroCel.waitForTimeout(3000);
  verificar('L15c PRIVACIDADE: outro aparelho com o endereço geral também não vê nada de ninguém', { form: true, nomes: false }, { form: await outroCel.isVisible('#rsvpForm'), nomes: /Ana Maria Lima|Beto Lima/.test(await outroCel.textContent('body')) });
  await outroCel.context().close();
  // de volta à primeira aba: "Fazer outra confirmação" esquece a resposta (celular compartilhado)
  await page.click('#rsvpAlterar').catch(() => {});
  await page.goto(BASE + '/e/' + slug + '/'); await page.waitForTimeout(3000);
  await page.click('#rsvpOutra'); await page.waitForTimeout(500);
  verificar('L15d "Fazer outra confirmação" abre o formulário vazio, sem nomes da confirmação anterior e sem o código guardado',
    { form: true, cartoes: 1, nomeVazio: '', semNomes: true, guardado: null },
    { form: await page.isVisible('#rsvpForm'), cartoes: await page.locator('.rsvp-ins').count(), nomeVazio: await page.locator('input[id^="rsvpDocNome-"]').first().inputValue(), semNomes: !/Ana Maria Lima|Beto Lima/.test(await page.textContent('#rsvp') + (await page.isVisible('#heroConvite') ? await page.textContent('#heroConvite') : '')), guardado: await page.evaluate((s) => sessionStorage.getItem('inscricao:' + s), slug) });
  // layout: CPF desde o começo e a pergunta de presença separada do "É criança"
  verificar('L15e o CPF aparece desde o começo (antes de escolher a resposta) e a pergunta "vai à festa?" fica acima das respostas',
    { cpf: true, pergunta: 'Você vai à festa?', ordem: true },
    await page.evaluate(() => { const card = document.querySelector('.rsvp-pessoa'); const cpf = card.querySelector('input[id^="rsvpDocCpf-"]'); const perg = card.querySelector('.rsvp-ins-pergunta'); const chk = card.querySelector('input[type=checkbox]'); const ops = card.querySelector('.rsvp-opcoes');
      const antes = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { cpf: !!cpf && cpf.offsetParent !== null, pergunta: perg && perg.textContent, ordem: antes(chk, perg) && antes(perg, ops) }; }));
  await page.locator('input[id^="rsvpDocNome-"]').first().fill('Raphael da Costa');
  verificar('L15f a pergunta usa o primeiro nome digitado', 'Raphael vai à festa?', await page.textContent('.rsvp-ins-pergunta'));
  // código guardado que não vale mais: volta ao formulário vazio
  await page.evaluate((s) => sessionStorage.setItem('inscricao:' + s, 'ZZZZZZ'), slug);
  await page.goto(BASE + '/e/' + slug + '/'); await page.waitForTimeout(3000);
  verificar('L16 código guardado que não vale mais: o convite volta ao formulário do link único', { form: true, erro: false, guardado: null },
    { form: await page.isVisible('#rsvpForm'), erro: await page.isVisible('#rsvpErro'), guardado: await page.evaluate((s) => sessionStorage.getItem('inscricao:' + s), slug) });

  // ---------- painel: CPF repetido ----------
  const adm = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  await adm.addInitScript((a) => { sessionStorage.setItem('rsvp-acesso:master', a); }, AUTH);
  const pa = await adm.newPage();
  pa.on('pageerror', (e) => erros.push('painel: ' + e.message));
  await pa.goto(BASE + '/admin/?e=' + slug + '#respostas'); await pa.waitForTimeout(3000);
  verificar('L17 o painel avisa o CPF repetido (mesma pessoa confirmou duas vezes)', true, (await pa.locator('.portaria-situacao', { hasText: 'CPF repetido' }).count()) === 2);
  await adm.close();

  // ---------- prazo encerrado ----------
  await api('POST', '/api/admin/conteudo', { 'hero.prazo_iso': '2020-01-01T23:59:00-03:00' }, slug);
  verificar('L18 depois do prazo, o servidor recusa', true, /prazo/.test((await inscrever(valido)).erro || ''));
  const p2 = await ctx.newPage();
  await p2.goto(BASE + '/e/' + slug + '/'); await p2.waitForTimeout(2500);
  verificar('L18b depois do prazo, o formulário não aparece e o aviso sim', { form: false, aviso: true }, { form: await p2.isVisible('#rsvpForm'), aviso: /prazo/i.test(await p2.textContent('#rsvpErro')) });
  await ctx.close();
  if (erros.length) resultados.push({ cenario: 'L19 erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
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
