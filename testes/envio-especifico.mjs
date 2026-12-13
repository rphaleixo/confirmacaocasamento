// Teste do ENVIO PARA UM CONVIDADO ESPECÍFICO: botão WhatsApp da linha da pessoa e "Escolher pessoas" na janela de envio.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/envio-especifico.mjs [http://localhost:8799]
//
// Só roda em localhost: ele CRIA eventos de teste (a API não apaga eventos).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:8799';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Recusado: este teste só roda contra localhost.'); process.exit(2); }
const USER = process.env.ADMIN_USER || 'mestre', PASS = process.env.ADMIN_PASSWORD || 'senha123';
const AUTH = 'Basic ' + Buffer.from(USER + ':' + PASS).toString('base64');
const CAPTURAS = process.env.CAPTURAS || '';
const { chromium } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

const resultados = [];
const verificar = (cenario, esperado, obtido) => resultados.push({ cenario, esperado, obtido, ok: JSON.stringify(esperado) === JSON.stringify(obtido) });
async function api(metodo, caminho, corpo, slug) {
  const url = BASE + caminho + (slug ? (caminho.includes('?') ? '&' : '?') + 'e=' + slug : '');
  const r = await fetch(url, { method: metodo, headers: { 'content-type': 'application/json', Authorization: AUTH }, body: corpo ? JSON.stringify(corpo) : undefined });
  return Object.assign({}, await r.json().catch(() => ({})), { _http: r.status });
}
const sufixo = Math.random().toString(36).slice(2, 7);
const dataDaquiA = (n) => { const h = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(h[0], h[1] - 1, h[2] + n)).toISOString().slice(0, 10) + 'T16:00:00-03:00'; };

const slug = 'esp-' + sufixo;
const PESSOAS = [['G1', 'Família Souza', 'Carla Souza', '(41) 99999-1001'], ['G1', 'Família Souza', 'Davi Souza', '(41) 99999-1002'], ['G2', 'Família Lima', 'Eva Lima', '(41) 99999-1003']];
async function preparar() {
  await api('POST', '/api/admin/eventos', { nome: 'Específico ' + sufixo, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  await api('POST', '/api/admin/conteudo', { 'hero.data_iso': dataDaquiA(20), 'hero.data_display': '12 de junho de 2027' }, slug);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  for (const g of ['G1', 'G2']) await api('POST', '/api/admin/grupos', { nomeGrupo: PESSOAS.find((x) => x[0] === g)[1], codigo: 'E' + sufixo.toUpperCase() + g }, slug);
  for (const [g, , nome, tel] of PESSOAS) await api('POST', '/api/admin/convidados', { nome, telefone: tel, codigoGrupo: 'E' + sufixo.toUpperCase() + g, tipo: 'adulto' }, slug);
}
async function entrar(ctx) {
  await ctx.addInitScript(() => { window.__abertas = []; const o = window.open; window.open = function (u) { if (/whatsapp/.test(String(u))) { window.__abertas.push(String(u)); return { focus() {} }; } return o.apply(window, arguments); }; });
  const p = await ctx.newPage();
  const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(BASE + '/admin/?e=' + slug + '#respostas');
  await p.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), slug);
  await p.fill('#loginUsuario', USER); await p.fill('#loginSenha', PASS); await p.click('#loginBtn');
  await p.waitForSelector('#app:not([hidden])'); await p.waitForTimeout(2000);
  return { p, erros };
}
const telefoneAberto = (u) => (decodeURIComponent(u).match(/phone=(\d+)/) || [])[1] || '';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  await preparar();
  for (const [largura, altura] of [[390, 844], [1366, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura } });
    const { p, erros } = await entrar(ctx);

    // ---------- botão WhatsApp na linha da pessoa ----------
    const linha = p.locator('#tab-respostas .rs-linha', { hasText: 'Davi Souza' }).first();
    await linha.locator('button', { hasText: 'WhatsApp' }).click();
    await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 });
    await p.waitForTimeout(500);
    const unica = await p.evaluate(() => ({
      titulo: document.getElementById('me-titulo').textContent,
      quemRecebe: !!document.querySelector('#modal-evento input[name=fila-publico]'),
      tipos: [...document.querySelectorAll('#modal-evento input[name=fila-tipo]')].map((r) => r.value),
      botao: (document.querySelector('#me-foot .prim') || {}).textContent,
      rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    verificar('X1 (' + largura + ' px) WhatsApp da linha abre a janela só para a pessoa, com os três tipos de mensagem', { titulo: 'Enviar para Davi Souza', quemRecebe: false, tipos: ['convite', 'lembrete', 'contagem'], botao: 'Iniciar envio (1)', rolagemLateral: false }, unica);
    if (largura === 390) {
      await p.locator('#modal-evento label', { hasText: 'Faltam X dias' }).click();
      await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
      await p.getByRole('button', { name: 'Iniciar envio (1)' }).click();
      await p.waitForSelector('#modal-evento .fila-atual .fila-bolha', { timeout: 20000 });
      await p.getByRole('button', { name: /Abrir no WhatsApp/ }).click(); await p.waitForTimeout(800);
      const aberta = (await p.evaluate(() => window.__abertas)).pop() || '';
      verificar('X2 a contagem vai para a própria pessoa (telefone e nome dela, link com &faltam=20)', { telefone: '5541999991002', nome: true, faltam: true }, { telefone: telefoneAberto(aberta), nome: decodeURIComponent(aberta).includes('Davi'), faltam: decodeURIComponent(aberta).includes('&faltam=20') });
      await p.getByRole('button', { name: 'Fechar' }).first().click().catch(() => {});
      await p.waitForTimeout(600);
      // de novo no mesmo dia: a pessoa escolhida continua na fila (não some por "já recebeu hoje")
      await p.locator('#tab-respostas .rs-linha', { hasText: 'Davi Souza' }).first().locator('button', { hasText: 'WhatsApp' }).click();
      await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 });
      await p.locator('#modal-evento label', { hasText: 'Faltam X dias' }).click();
      await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
      verificar('X3 enviar de novo para a mesma pessoa no mesmo dia continua possível', 'Iniciar envio (1)', (await p.locator('#me-foot .prim').textContent()).trim());
      await p.getByRole('button', { name: 'Cancelar' }).click().catch(() => {});
      await p.waitForTimeout(600);
    }

    // ---------- "Escolher pessoas" na janela de envio ----------
    await p.evaluate(() => document.getElementById('rs-contagem').click());
    await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
    const opcoes = await p.evaluate(() => [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()));
    verificar('X4 (' + largura + ' px) "Quem recebe" tem a opção "Escolher pessoas"', ['Quem confirmou presença (0)', 'Todos os convidados (3)', 'Escolher pessoas'], opcoes);
    await p.locator('#modal-evento label', { hasText: 'Escolher pessoas' }).click();
    await p.waitForTimeout(400);
    const vazio = await p.evaluate(() => ({ botao: document.querySelector('#me-foot .prim').textContent, desativado: document.querySelector('#me-foot .prim').disabled, pessoas: document.querySelectorAll('#modal-evento .fila-pessoa').length, foco: document.activeElement && document.activeElement.id }));
    verificar('X5 (' + largura + ' px) sem ninguém marcado o envio fica desativado e a lista mostra todos, com a busca em foco', { botao: 'Marque quem vai receber', desativado: true, pessoas: 3, foco: 'fila-busca' }, vazio);
    await p.fill('#fila-busca', 'davi');
    await p.waitForTimeout(200);
    const achados = await p.evaluate(() => [...document.querySelectorAll('#modal-evento .fila-pessoa b')].map((b) => b.textContent));
    verificar('X6 (' + largura + ' px) a busca filtra pelo nome', ['Davi Souza'], achados);
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Davi Souza' }).click();
    await p.fill('#fila-busca', 'lima'); await p.waitForTimeout(200);
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Eva Lima' }).click();
    const marcado = await p.evaluate(() => ({ botao: document.querySelector('#me-foot .prim').textContent, rotulo: [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()).pop(), porGrupo: document.getElementById('fila-por-grupo').checked, busca: document.getElementById('fila-busca').value }));
    verificar('X7 (' + largura + ' px) marcar pessoas atualiza a contagem sem perder a busca; uma mensagem por pessoa', { botao: 'Iniciar envio (2)', rotulo: 'Escolher pessoas (2)', porGrupo: false, busca: 'lima' }, marcado);
    if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.locator('#modal-evento .fila-escolher').scrollIntoViewIfNeeded(); await p.screenshot({ path: CAPTURAS + '/escolher-pessoas-' + largura + '.png' }); }
    if (largura === 390) {
      await p.getByRole('button', { name: 'Iniciar envio (2)' }).click();
      await p.waitForSelector('#modal-evento .fila-atual .fila-bolha', { timeout: 20000 });
      const nomes = await p.evaluate(() => [...document.querySelectorAll('#modal-evento .fila-lista button')].map((b) => b.textContent.replace(/Família.*/, '').trim()));
      verificar('X8 a fila tem exatamente as pessoas escolhidas (Davi, não a Carla do mesmo grupo)', ['Davi Souza', 'Eva Lima'], nomes.sort());
      await p.getByRole('button', { name: /Abrir no WhatsApp/ }).click(); await p.waitForTimeout(1200);
      await p.getByRole('button', { name: /Abrir no WhatsApp/ }).click(); await p.waitForTimeout(1200);
      const tels = (await p.evaluate(() => window.__abertas)).slice(-2).map(telefoneAberto).sort();
      verificar('X9 o WhatsApp abre para os telefones das pessoas escolhidas', ['5541999991002', '5541999991003'], tels);
    }
    if (erros.length) resultados.push({ cenario: 'X10 (' + largura + ' px) erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
    await ctx.close();
  }
  // ---------- WhatsApp do GRUPO (Respostas › Por grupo e cartão do Painel): mesma janela, com escolha dentro do grupo ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const { p, erros } = await entrar(ctx);
    await p.locator('#tab-respostas button', { hasText: 'Por grupo' }).first().click(); await p.waitForTimeout(600);
    const cartao = p.locator('#tab-respostas .rs-grupo-topo', { hasText: 'Família Souza' }).first();
    await cartao.locator('button', { hasText: 'WhatsApp' }).click();
    await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 }); await p.waitForTimeout(400);
    const grupo = await p.evaluate(() => ({
      titulo: document.getElementById('me-titulo').textContent,
      tipos: [...document.querySelectorAll('#modal-evento input[name=fila-tipo]')].map((r) => r.value),
      quem: [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()),
      botao: document.querySelector('#me-foot .prim').textContent,
    }));
    verificar('X11 WhatsApp do grupo (Por grupo) abre a janela nova: três tipos, uma mensagem para o grupo', { titulo: 'Enviar para Família Souza', tipos: ['convite', 'lembrete', 'contagem'], quem: ['Família Souza (2)', 'Escolher pessoas'], botao: 'Iniciar envio (1)' }, grupo);
    await p.locator('#modal-evento label', { hasText: 'Escolher pessoas' }).click(); await p.waitForTimeout(300);
    const doGrupo = await p.evaluate(() => [...document.querySelectorAll('#modal-evento .fila-pessoa b')].map((b) => b.textContent));
    verificar('X12 "Escolher pessoas" no grupo mostra só as pessoas dele', ['Carla Souza', 'Davi Souza'], doGrupo);
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Davi Souza' }).click();
    await p.locator('#modal-evento label', { hasText: 'Lembrete do prazo' }).click(); await p.waitForTimeout(300);
    await p.getByRole('button', { name: 'Iniciar envio (1)' }).click();
    await p.waitForSelector('#modal-evento .fila-atual .fila-bolha', { timeout: 15000 });
    await p.getByRole('button', { name: /Abrir no WhatsApp/ }).click(); await p.waitForTimeout(800);
    const aberta = (await p.evaluate(() => window.__abertas)).pop() || '';
    verificar('X13 lembrete para uma pessoa escolhida dentro do grupo (telefone do Davi)', { telefone: '5541999991002', lembrete: true }, { telefone: telefoneAberto(aberta), lembrete: /Falta pouco para o prazo|prazo/.test(decodeURIComponent(aberta)) });
    await p.getByRole('button', { name: 'Fechar' }).first().click().catch(() => {});
    // cartão do grupo no Painel
    await p.evaluate(() => { location.hash = 'painel'; }); await p.waitForTimeout(1500);
    await p.locator('#tab-painel .grupo', { hasText: 'Família Souza' }).first().locator('button', { hasText: 'WhatsApp' }).click();
    await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 });
    verificar('X14 WhatsApp do cartão do grupo no Painel abre a mesma janela', 'Enviar para Família Souza', await p.locator('#me-titulo').textContent());
    if (erros.length) resultados.push({ cenario: 'X15 erros de página (grupo)', esperado: [], obtido: erros.slice(0, 3), ok: false });
    await ctx.close();
  }
} catch (e) {
  resultados.push({ cenario: 'ERRO NO TESTE', esperado: 'sem exceção', obtido: String((e && e.message) || e).split('\n')[0], ok: false });
} finally { await browser.close(); }

let falhas = 0;
for (const r of resultados) {
  if (!r.ok) falhas++;
  console.log((r.ok ? 'APROVADO  ' : 'REPROVADO ') + r.cenario + (r.ok ? '' : '\n    esperado: ' + JSON.stringify(r.esperado) + '\n    obtido:   ' + JSON.stringify(r.obtido)));
}
console.log('\n' + (resultados.length - falhas) + ' de ' + resultados.length + ' aprovados');
process.exit(falhas ? 1 : 0);
