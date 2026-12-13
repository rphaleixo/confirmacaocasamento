// Teste do lembrete "FALTAM X DIAS": imagem gerada no painel, texto editável, envio pela fila do WhatsApp e prévia do link.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/contagem.mjs [http://localhost:8799]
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
async function api(metodo, caminho, corpo, slug, comAuth = true) {
  const url = BASE + caminho + (slug ? (caminho.includes('?') ? '&' : '?') + 'e=' + slug : '');
  const r = await fetch(url, { method: metodo, headers: Object.assign({ 'content-type': 'application/json' }, comAuth ? { Authorization: AUTH } : {}), body: corpo ? JSON.stringify(corpo) : undefined });
  const j = await r.json().catch(() => ({}));
  return Object.assign(Array.isArray(j) ? [] : {}, j, { _http: r.status });
}
const sufixo = Math.random().toString(36).slice(2, 7);
// data daqui a N dias, no horário de Brasília
const dataDaquiA = (n) => { const h = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number); const d = new Date(Date.UTC(h[0], h[1] - 1, h[2] + n)); return d.toISOString().slice(0, 10) + 'T16:00:00-03:00'; };
const metas = async (url) => { const html = await (await fetch(url)).text(); const m = (p) => (html.match(new RegExp('<meta property="' + p + '" content="([^"]*)"')) || [])[1] || ''; return { imagem: m('og:image'), titulo: m('og:title').replace(/&#(\d+);/g, (x, n) => String.fromCodePoint(+n)) }; };

// evento de teste: nomes, data daqui a 30 dias, publicado, um grupo com duas pessoas (uma confirmada)
async function eventoComConvidados(slug, comData) {
  await api('POST', '/api/admin/eventos', { nome: 'Contagem ' + slug, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  await api('POST', '/api/admin/conteudo', Object.assign({ 'hero.noiva': 'Ana', 'hero.noivo': 'Beto' }, comData ? { 'hero.data_iso': dataDaquiA(30), 'hero.data_display': 'Daqui a um mês' } : {}), slug);
  if (comData) await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const codigo = 'K' + sufixo.toUpperCase() + (comData ? '1' : '2');
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Teste', codigo }, slug);
  for (const [nome, tel] of [['Carla Teste', '(41) 99999-0001'], ['Davi Teste', '(41) 99999-0002']]) await api('POST', '/api/admin/convidados', { nome, telefone: tel, codigoGrupo: codigo, tipo: 'adulto' }, slug);
  const ids = ((await api('GET', '/api/admin/painel', null, slug)).convidados || []).map((c) => c.id);
  await api('POST', '/api/admin/confirmar', { ids: [ids[0]], resposta: 'sim' }, slug);
  return codigo;
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  const slug = 'cont-' + sufixo, codigo = await eventoComConvidados(slug, true);
  const site = BASE + '/e/' + slug + '/';

  // ---------- servidor: a prévia do link ----------
  await api('POST', '/api/admin/conteudo', { 'compartilhar.contagem.30': '/media/contagem-teste.jpg', 'compartilhar.contagem.1': '/media/um.jpg', 'compartilhar.contagem.0': '/media/hoje.jpg' }, slug);
  const comImagem = await metas(site + '?c=' + codigo + '&faltam=30');
  verificar('S1 link com &faltam=30 mostra a imagem e o título da contagem', { imagem: true, titulo: true }, { imagem: comImagem.imagem.endsWith('/media/contagem-teste.jpg'), titulo: comImagem.titulo.startsWith('Faltam 30 dias · ') });
  verificar('S2 "Falta 1 dia" e "É hoje!" no singular e no dia', [true, true], [(await metas(site + '?c=' + codigo + '&faltam=1')).titulo.startsWith('Falta 1 dia · '), (await metas(site + '?c=' + codigo + '&faltam=0')).titulo.startsWith('É hoje! · ')]);
  const semCodigo = await metas(site + '?faltam=30');
  verificar('S3 sem código do convite, a prévia não mostra a contagem (nem a data)', { imagem: false, titulo: false }, { imagem: semCodigo.imagem.includes('contagem-teste'), titulo: semCodigo.titulo.startsWith('Faltam') });
  const invalidos = await Promise.all(['abc', '-3', '99999', '30.5'].map((v) => metas(site + '?c=' + codigo + '&faltam=' + v)));
  verificar('S4 valor de dias inválido é ignorado (prévia normal do convite)', [false, false, false, false], invalidos.map((x) => x.titulo.startsWith('Falta')));
  verificar('S5 número de dias sem imagem guardada usa a prévia normal', false, (await metas(site + '?c=' + codigo + '&faltam=31')).titulo.startsWith('Falta'));
  const publico = await (await fetch(BASE + '/api/conteudo?e=' + slug)).json();
  verificar('S6 quem não tem o código não recebe o endereço da imagem da contagem', false, Object.keys(publico).some((k) => k.startsWith('compartilhar.contagem.')));

  // ---------- painel: imagem, texto, públicos e envio ----------
  for (const [largura, altura] of [[390, 844], [1366, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura } });
    await ctx.addInitScript(() => { window.__abertas = []; const o = window.open; window.open = function (u) { if (/whatsapp/.test(String(u))) { window.__abertas.push(String(u)); return { focus() {} }; } return o.apply(window, arguments); }; });
    const p = await ctx.newPage();
    const erros = []; p.on('pageerror', (e) => erros.push(e.message));
    await p.goto(BASE + '/admin/?e=' + slug + '#convidados');
    await p.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), slug);
    await p.fill('#loginUsuario', USER); await p.fill('#loginSenha', PASS); await p.click('#loginBtn');
    await p.waitForSelector('#app:not([hidden])'); await p.waitForTimeout(2000);
    await p.evaluate(() => document.getElementById('rs-contagem').click());
    await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 }).catch(() => {});
    await p.waitForTimeout(500);
    const cfg = await p.evaluate(() => {
      const img = document.querySelector('#modal-evento .fila-contagem img');
      const marcado = document.querySelector('#modal-evento input[name=fila-tipo]:checked');
      return { tipo: marcado && marcado.value, larguraImagem: img ? img.naturalWidth : 0, rotulo: (document.querySelector('#modal-evento .fila-contagem .rot') || {}).textContent || '', texto: (document.querySelector('#modal-evento textarea') || {}).value || '' };
    });
    verificar('P1 (' + largura + ' px) "Avisar quantos dias faltam" abre a fila já no tipo contagem, com a imagem de 30 dias desenhada', { tipo: 'contagem', larguraImagem: 1200, rotulo: true, texto: true }, { tipo: cfg.tipo, larguraImagem: cfg.larguraImagem, rotulo: /Faltam 30 dias/.test(cfg.rotulo), texto: cfg.texto.includes('{faltam}') && cfg.texto.includes('{link}') });
    if (largura === 390) {
      // texto editado e guardado como padrão (passo Mensagem)
      await p.fill('#modal-evento textarea', 'Oi {nome}! {faltam} pra festa! {link}');
      await p.locator('label[for=fila-guardar]').click();
    }
    if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.screenshot({ path: CAPTURAS + '/fila-contagem-' + largura + '.png', fullPage: false }); }
    await p.locator('#me-foot button', { hasText: /^Continuar/ }).click(); await p.waitForTimeout(400);
    const dest = await p.evaluate(() => ({ publicos: [...document.querySelectorAll('#modal-evento input[name=fila-publico]')].map((r) => r.parentElement.textContent.trim()), rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth }));
    verificar('P2 (' + largura + ' px) no passo Destinatários dá para escolher quem recebe: quem confirmou (1), todos (2) ou pessoas escolhidas, sem rolagem lateral', { publicos: ['Quem confirmou presença (1)', 'Todos os convidados (2)', 'Escolher pessoas'], rolagemLateral: false }, dest);

    if (largura === 390) {
      await p.locator('#modal-evento label', { hasText: 'Todos os convidados' }).click();
      await p.waitForTimeout(300);
      let subiu = 0; p.on('request', (r) => { if (r.method() === 'POST' && /\/api\/admin\/upload/.test(r.url())) subiu++; });
      await irParaConfirmacao(p); // a imagem é guardada ao chegar na confirmação
      const bolha = (await p.locator('#modal-evento .fila-bolha').first().textContent().catch(() => '')) || '';
      await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(1200); // um grupo = uma mensagem
      const guardado = await (await fetch(BASE + '/api/conteudo?e=' + slug, { headers: { Authorization: AUTH } })).json();
      verificar('P3 a imagem é enviada e guardada para "30 dias", e o texto vira o padrão', { subiu: 1, imagem: true, padrao: 'Oi {nome}! {faltam} pra festa! {link}' }, { subiu, imagem: /^\/media\/.+\.jpg$/.test(guardado['compartilhar.contagem.30'] || ''), padrao: guardado['config.mensagem_contagem'] });
      verificar('P4 a mensagem de cada pessoa usa o texto editado, "Faltam 30 dias" e o link com &faltam=30', true, /^Oi \S+! Faltam 30 dias pra festa! http\S+\?c=\w+&faltam=30$/.test(bolha.trim()));
      const aberta = (await p.evaluate(() => window.__abertas))[0] || '';
      verificar('P5 o WhatsApp abre com essa mensagem (o mesmo envio do convite)', true, decodeURIComponent(aberta).includes('Faltam 30 dias pra festa!') && decodeURIComponent(aberta).includes('&faltam=30'));
      const img = await fetch(BASE + guardado['compartilhar.contagem.30']);
      verificar('P6 a imagem guardada é um JPEG servido normalmente', { http: 200, tipo: 'image/jpeg' }, { http: img.status, tipo: img.headers.get('content-type') });
      const previaReal = await metas(site + '?c=' + codigo + '&faltam=30');
      verificar('P7 o link enviado mostra a imagem nova na prévia', true, previaReal.imagem.endsWith(guardado['compartilhar.contagem.30']));
    }
    if (erros.length) resultados.push({ cenario: 'P8 (' + largura + ' px) erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
    await ctx.close();
  }

  // ---------- evento sem data: avisa e não deixa enviar ----------
  const semData = 'cont-sd-' + sufixo; await eventoComConvidados(semData, false);
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE + '/admin/?e=' + semData + '#convidados');
  await p2.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), semData);
  await p2.fill('#loginUsuario', USER); await p2.fill('#loginSenha', PASS); await p2.click('#loginBtn');
  await p2.waitForSelector('#app:not([hidden])'); await p2.waitForTimeout(2000);
  await p2.evaluate(() => document.getElementById('rs-contagem').click());
  await p2.waitForTimeout(2500);
  const aviso = await p2.locator('#modal-evento .fila-contagem [role=alert]').first().textContent().catch(() => '');
  const desativado = await p2.locator('#me-foot .prim').first().isDisabled().catch(() => null);
  verificar('P9 sem a data do evento, a tela explica o que falta e o envio fica desativado', { aviso: true, desativado: true }, { aviso: /Defina o dia do evento/.test(aviso || ''), desativado });
  await ctx2.close();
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
