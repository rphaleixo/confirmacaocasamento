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

// janela de envio em passos: segue com "Continuar" até a confirmação e espera "Ir para o WhatsApp" ficar disponível
async function irParaConfirmacao(p) {
  for (let k = 0; k < 4; k++) {
    if (await p.locator('#me-passos .md-passo.atual', { hasText: 'Confirmação' }).count()) break;
    await p.locator('#me-foot button', { hasText: /^Continuar/ }).click(); await p.waitForTimeout(300);
  }
  await p.waitForFunction(() => { const b = document.querySelector('#me-foot button.prim'); return b && !b.disabled && /^Ir para o WhatsApp/.test(b.textContent); }, null, { timeout: 20000 });
}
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

    // ---------- botão WhatsApp na linha da pessoa: Mensagem › Confirmação › WhatsApp ----------
    const linha = p.locator('#tab-respostas .rs-linha', { hasText: 'Davi Souza' }).first();
    await linha.locator('button', { hasText: 'WhatsApp' }).click();
    await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 });
    await p.waitForTimeout(500);
    const unica = await p.evaluate(() => ({
      titulo: document.getElementById('me-titulo').textContent,
      passos: [...document.querySelectorAll('#me-passos .md-passo')].map((x) => x.textContent),
      quemRecebe: !!document.querySelector('#modal-evento input[name=fila-publico]'),
      tipos: [...document.querySelectorAll('#modal-evento input[name=fila-tipo]')].map((r) => r.value),
      botao: (document.querySelector('#me-foot .prim') || {}).textContent,
      rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    verificar('X1 (' + largura + ' px) WhatsApp da linha: passos Mensagem › Confirmação, só para a pessoa, com os três tipos de mensagem', { titulo: 'Enviar para Davi Souza', passos: ['1. Mensagem', '2. Confirmação'], quemRecebe: false, tipos: ['convite', 'lembrete', 'contagem'], botao: 'Continuar →', rolagemLateral: false }, unica);
    if (largura === 390) {
      await p.locator('#modal-evento label', { hasText: 'Faltam X dias' }).click();
      await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
      await irParaConfirmacao(p);
      const conf = await p.evaluate(() => ({ resumo: document.querySelector('#modal-evento .fila-resumo').textContent, botao: document.querySelector('#me-foot .prim').textContent, aviso: (document.querySelector('#modal-evento .fila-volta') || {}).textContent || '' }));
      verificar('X1b a confirmação resume o envio (Faltam 20 dias, 1 mensagem) e diz para apertar Enviar no WhatsApp', { tipo: true, um: true, botao: 'Ir para o WhatsApp', aviso: true }, { tipo: /Faltam X dias \(Faltam 20 dias\)/.test(conf.resumo), um: /1 mensagem/.test(conf.resumo), botao: conf.botao, aviso: /aperte Enviar/.test(conf.aviso) && !/próxima/.test(conf.aviso) });
      await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(900);
      const aberta = (await p.evaluate(() => window.__abertas)).pop() || '';
      verificar('X2 "Ir para o WhatsApp" já abre a contagem para a própria pessoa (telefone e nome dela, link com &faltam=20)', { telefone: '5541999991002', nome: true, faltam: true }, { telefone: telefoneAberto(aberta), nome: decodeURIComponent(aberta).includes('Davi'), faltam: decodeURIComponent(aberta).includes('&faltam=20') });
      verificar('X2b com uma mensagem só, a tela final lembra de apertar Enviar', true, /Aperte Enviar no WhatsApp para concluir/.test(await p.locator('#me-corpo').textContent()));
      await p.getByRole('button', { name: 'Fechar' }).first().click().catch(() => {});
      await p.waitForTimeout(600);
      // de novo no mesmo dia: a pessoa escolhida continua na fila (não some por "já recebeu hoje")
      await p.locator('#tab-respostas .rs-linha', { hasText: 'Davi Souza' }).first().locator('button', { hasText: 'WhatsApp' }).click();
      await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 });
      await p.locator('#modal-evento label', { hasText: 'Faltam X dias' }).click();
      await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
      await irParaConfirmacao(p);
      verificar('X3 enviar de novo para a mesma pessoa no mesmo dia continua possível', 'Ir para o WhatsApp', (await p.locator('#me-foot .prim').textContent()).trim());
      await p.getByRole('button', { name: 'Cancelar' }).click().catch(() => {});
      await p.waitForTimeout(600);
    }

    // ---------- fila: Mensagem › Destinatários ("Escolher pessoas") › Confirmação ----------
    await p.evaluate(() => document.getElementById('rs-contagem').click());
    await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
    const passosFila = await p.evaluate(() => [...document.querySelectorAll('#me-passos .md-passo')].map((x) => x.textContent));
    await p.locator('#me-foot button', { hasText: /^Continuar/ }).click(); await p.waitForTimeout(400);
    const opcoes = await p.evaluate(() => [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()));
    verificar('X4 (' + largura + ' px) a fila tem três passos e, no segundo, "Quem recebe" com "Escolher pessoas"', { passos: ['1. Mensagem', '2. Destinatários', '3. Confirmação'], opcoes: ['Quem confirmou presença (0)', 'Todos os convidados (3)', 'Escolher pessoas'] }, { passos: passosFila, opcoes });
    await p.locator('#modal-evento label', { hasText: 'Escolher pessoas' }).click();
    await p.waitForTimeout(400);
    const vazio = await p.evaluate(() => ({ botao: document.querySelector('#me-foot .prim').textContent, desativado: document.querySelector('#me-foot .prim').disabled, pessoas: document.querySelectorAll('#modal-evento .fila-pessoa').length, foco: document.activeElement && document.activeElement.id }));
    verificar('X5 (' + largura + ' px) sem ninguém marcado não dá para continuar e a lista mostra todos, com a busca em foco', { botao: 'Marque quem vai receber', desativado: true, pessoas: 3, foco: 'fila-busca' }, vazio);
    await p.fill('#fila-busca', 'davi');
    await p.waitForTimeout(200);
    const achados = await p.evaluate(() => [...document.querySelectorAll('#modal-evento .fila-pessoa b')].map((b) => b.textContent));
    verificar('X6 (' + largura + ' px) a busca filtra pelo nome', ['Davi Souza'], achados);
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Davi Souza' }).click();
    await p.fill('#fila-busca', 'lima'); await p.waitForTimeout(200);
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Eva Lima' }).click();
    const marcado = await p.evaluate(() => ({ botao: document.querySelector('#me-foot .prim').textContent, rotulo: [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()).pop(), porGrupo: document.getElementById('fila-por-grupo').checked, busca: document.getElementById('fila-busca').value }));
    verificar('X7 (' + largura + ' px) marcar pessoas atualiza a contagem sem perder a busca; uma mensagem por pessoa', { botao: 'Continuar (2) →', rotulo: 'Escolher pessoas (2)', porGrupo: false, busca: 'lima' }, marcado);
    if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.locator('#modal-evento .fila-escolher').scrollIntoViewIfNeeded(); await p.screenshot({ path: CAPTURAS + '/escolher-pessoas-' + largura + '.png' }); }
    await irParaConfirmacao(p);
    const conf = await p.evaluate(() => ({ nomes: [...document.querySelectorAll('#modal-evento .fila-quem li b')].map((b) => b.textContent), botao: document.querySelector('#me-foot .prim').textContent, aviso: (document.querySelector('#modal-evento .fila-volta') || {}).textContent || '', rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth }));
    verificar('X8 (' + largura + ' px) a confirmação lista exatamente as pessoas escolhidas e explica que é preciso voltar para mandar a próxima', { nomes: ['Davi Souza', 'Eva Lima'], botao: 'Ir para o WhatsApp (1 de 2)', aviso: true, rolagemLateral: false }, { nomes: conf.nomes.sort(), botao: conf.botao, aviso: /Volte para (este navegador|esta aba) para mandar a próxima\. São 2 mensagens/.test(conf.aviso), rolagemLateral: conf.rolagemLateral });
    if (CAPTURAS) await p.screenshot({ path: CAPTURAS + '/confirmacao-' + largura + '.png' });
    if (largura === 390) {
      await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(1200);
      const aviso = (await p.locator('#modal-evento .fila-volta.forte').textContent().catch(() => '')) || '';
      verificar('X8b depois da primeira, a tela pede para voltar ao navegador e mandar a próxima', true, /^Enviou para .+\? Então siga para a próxima\..*volte para (este navegador|esta aba)/.test(aviso.trim()));
      if (CAPTURAS) await p.screenshot({ path: CAPTURAS + '/envio-proxima-390.png' });
      await p.getByRole('button', { name: /Abrir no WhatsApp/ }).click(); await p.waitForTimeout(1200);
      const tels = (await p.evaluate(() => window.__abertas)).slice(-2).map(telefoneAberto).sort();
      verificar('X9 o WhatsApp abre para os telefones das pessoas escolhidas', ['5541999991002', '5541999991003'], tels);
    }
    if (erros.length) resultados.push({ cenario: 'X10 (' + largura + ' px) erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
    await ctx.close();
  }
  // ---------- WhatsApp do GRUPO (Respostas › Por grupo e cartão do Painel): Mensagem › Confirmação, com quem do grupo recebe ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const { p, erros } = await entrar(ctx);
    await p.locator('#tab-respostas button', { hasText: 'Por grupo' }).first().click(); await p.waitForTimeout(600);
    const cartao = p.locator('#tab-respostas .rs-grupo-topo', { hasText: 'Família Souza' }).first();
    await cartao.locator('button', { hasText: 'WhatsApp' }).click();
    await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 }); await p.waitForTimeout(400);
    const grupo = await p.evaluate(() => ({
      titulo: document.getElementById('me-titulo').textContent,
      passos: [...document.querySelectorAll('#me-passos .md-passo')].map((x) => x.textContent),
      tipos: [...document.querySelectorAll('#modal-evento input[name=fila-tipo]')].map((r) => r.value),
      botao: document.querySelector('#me-foot .prim').textContent,
    }));
    verificar('X11 WhatsApp do grupo: passos Mensagem › Confirmação, com os três tipos', { titulo: 'Enviar para Família Souza', passos: ['1. Mensagem', '2. Confirmação'], tipos: ['convite', 'lembrete', 'contagem'], botao: 'Continuar →' }, grupo);
    await p.locator('#modal-evento label', { hasText: 'Lembrete do prazo' }).click(); await p.waitForTimeout(300);
    await irParaConfirmacao(p);
    const doGrupo = await p.evaluate(() => ({ pessoas: [...document.querySelectorAll('#modal-evento .fila-pessoa b')].map((b) => b.textContent), marcadas: [...document.querySelectorAll('#modal-evento .fila-pessoa')].filter((l) => l.querySelector('input').checked).map((l) => l.querySelector('b').textContent) }));
    verificar('X12 a confirmação do grupo mostra quem dele recebe (uma pessoa marcada) e deixa trocar', { pessoas: ['Carla Souza', 'Davi Souza'], marcadas: 1 }, { pessoas: doGrupo.pessoas, marcadas: doGrupo.marcadas.length });
    for (const nome of doGrupo.marcadas) await p.locator('#modal-evento .fila-pessoa', { hasText: nome }).click();
    await p.locator('#modal-evento .fila-pessoa', { hasText: 'Davi Souza' }).click(); await p.waitForTimeout(300);
    await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(900);
    const aberta = (await p.evaluate(() => window.__abertas)).pop() || '';
    verificar('X13 lembrete para a pessoa escolhida dentro do grupo (telefone do Davi)', { telefone: '5541999991002', lembrete: true }, { telefone: telefoneAberto(aberta), lembrete: /prazo|responda/i.test(decodeURIComponent(aberta)) });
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
