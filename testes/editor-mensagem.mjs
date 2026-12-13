// Teste do EDITOR DA MENSAGEM da fila do WhatsApp: formatação (*negrito*, _itálico_, ~riscado~, ```mono```, citação, listas),
// campos dinâmicos ({nome}, {link}, {prazo}, {data}, {local}, {grupo}, {faltam}, {dias}) e prévia de como a mensagem chega.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/editor-mensagem.mjs [http://localhost:8799]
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

async function evento(slug, comLocal) {
  await api('POST', '/api/admin/eventos', { nome: 'Editor ' + slug, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  await api('POST', '/api/admin/conteudo', Object.assign({ 'hero.data_iso': dataDaquiA(30), 'hero.data_display': '12 de junho de 2027', 'hero.horario_display': 'às 16h00' }, comLocal ? { 'mapa.local_nome': 'Espaço Jardim' } : {}), slug);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const codigo = 'W' + sufixo.toUpperCase() + (comLocal ? '1' : '2');
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Souza', codigo }, slug);
  await api('POST', '/api/admin/convidados', { nome: 'Carla Souza', telefone: '(41) 99999-0101', codigoGrupo: codigo, tipo: 'adulto' }, slug);
  return codigo;
}
async function abrirFila(ctx, slug, botao) {
  const p = await ctx.newPage();
  const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(BASE + '/admin/?e=' + slug + '#convidados');
  await p.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), slug);
  await p.fill('#loginUsuario', USER); await p.fill('#loginSenha', PASS); await p.click('#loginBtn');
  await p.waitForSelector('#app:not([hidden])'); await p.waitForTimeout(2000);
  await p.evaluate((b) => document.getElementById(b).click(), botao);
  await p.waitForSelector('#modal-evento .wa-barra', { timeout: 20000 });
  await p.waitForTimeout(1500);
  return { p, erros };
}
const ta = '#modal-evento .wa-editor textarea';
const selecionar = (p, ini, fim) => p.evaluate(([s, a, b]) => { const t = document.querySelector(s); t.focus(); t.setSelectionRange(a, b); }, [ta, ini, fim]);
const valor = (p) => p.locator(ta).inputValue();
const botaoBarra = (p, nome) => p.locator('#modal-evento .wa-barra button', { hasText: nome }).first();

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  const slug = 'edm-' + sufixo; await evento(slug, true);
  for (const [largura, altura] of [[390, 844], [1366, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura } });
    await ctx.addInitScript(() => { window.__abertas = []; const o = window.open; window.open = function (u) { if (/whatsapp/.test(String(u))) { window.__abertas.push(String(u)); return { focus() {} }; } return o.apply(window, arguments); }; });
    const { p, erros } = await abrirFila(ctx, slug, 'rs-contagem');
    const tela = await p.evaluate(() => ({
      barra: [...document.querySelectorAll('#modal-evento .wa-barra button')].map((b) => b.textContent),
      campos: [...document.querySelectorAll('#modal-evento .wa-campos button')].map((b) => b.textContent),
      pequenos: [...document.querySelectorAll('#modal-evento .wa-barra button, #modal-evento .wa-campos button')].filter((b) => { const r = b.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).length,
      rolagemLateral: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    verificar('E1 (' + largura + ' px) barra de formatação e campos da contagem', { barra: ['Negrito', 'Itálico', 'Riscado', 'Mono', 'Citação', '• Lista', '1. Lista'], campos: ['Nome', 'Link do convite', 'Prazo', 'Data da festa', 'Local', 'Grupo', 'Faltam X dias', 'Número de dias'] }, { barra: tela.barra, campos: tela.campos });
    verificar('E2 (' + largura + ' px) todos os botões com 44 px ou mais e sem rolagem lateral', { pequenos: 0, rolagemLateral: false }, { pequenos: tela.pequenos, rolagemLateral: tela.rolagemLateral });

    if (largura === 390) {
      await p.fill(ta, 'Oi {nome}! festa chegando');
      await selecionar(p, 11, 16); await botaoBarra(p, "Negrito").click();         // "festa" → *festa*
      verificar('E3 Negrito envolve o trecho selecionado', 'Oi {nome}! *festa* chegando', await valor(p));
      await selecionar(p, 19, 27); await botaoBarra(p, "Riscado").click();          // "chegando" → ~chegando~
      verificar('E4 Riscado envolve o trecho selecionado', 'Oi {nome}! *festa* ~chegando~', await valor(p));
      const fim = (await valor(p)).length;
      await selecionar(p, fim, fim); await p.keyboard.type(' ');
      await botaoBarra(p, 'Itálico').click(); await p.keyboard.type('logo');        // sem seleção: "__" com o cursor no meio
      verificar('E5 Itálico sem seleção põe os símbolos e o cursor no meio', 'Oi {nome}! *festa* ~chegando~ _logo_', await valor(p));
      await p.fill(ta, 'linha um\nlinha dois');
      await selecionar(p, 0, 18); await botaoBarra(p, '1. Lista').click();
      verificar('E6 Lista numerada em várias linhas', '1. linha um\n2. linha dois', await valor(p));
      await p.fill(ta, 'Oi ');
      await selecionar(p, 3, 3);
      for (const campo of ['Nome', 'Grupo', 'Data da festa', 'Local', 'Faltam X dias', 'Link do convite']) { await p.locator('#modal-evento .wa-campos button', { hasText: campo }).click(); await p.keyboard.type(' '); }
      verificar('E7 os campos entram onde está o cursor', 'Oi {nome} {grupo} {data} {local} {faltam} {link} ', await valor(p));
      await p.fill(ta, '*{faltam}* para o casamento, {nome} ({grupo})! Dia {data}, no {local}. {link}');
      await p.waitForTimeout(300);
      const previa = await p.locator('#modal-evento .fila-bolha').first().innerHTML();
      verificar('E8 a prévia mostra a mensagem como chega: negrito e campos preenchidos', true, /^<b>Faltam 30 dias<\/b> para o casamento, Carla \(Família Souza\)! Dia 12 de junho de 2027 às 16h00, no Espaço Jardim\. <span class="wa-link">http\S+&amp;faltam=30<\/span>$/.test(previa.trim()));
      if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.locator('#modal-evento .wa-editor').scrollIntoViewIfNeeded(); await p.screenshot({ path: CAPTURAS + '/editor-mensagem-390.png' }); }
      await irParaConfirmacao(p);
      const bolhaEnvio = await p.locator('#modal-evento .fila-bolha').first().innerHTML();
      verificar('E9 a confirmação mostra a formatação', true, bolhaEnvio.startsWith('<b>Faltam 30 dias</b>'));
      await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(800);
      const aberta = decodeURIComponent((await p.evaluate(() => window.__abertas))[0] || '');
      verificar('E10 o WhatsApp recebe os símbolos de formatação (que ele mesmo transforma) e os campos preenchidos', true, aberta.includes('text=*Faltam 30 dias* para o casamento, Carla (Família Souza)! Dia 12 de junho de 2027 às 16h00, no Espaço Jardim.'));
    } else if (CAPTURAS) { await p.screenshot({ path: CAPTURAS + '/editor-mensagem-1366.png' }); }
    if (erros.length) resultados.push({ cenario: 'E11 (' + largura + ' px) erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
    await ctx.close();
  }

  // convite comum: sem os campos da contagem; local vazio não deixa buraco
  const slug2 = 'edm2-' + sufixo; await evento(slug2, false);
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 800 } });
  const { p: p2 } = await abrirFila(ctx2, slug2, 'btn-fila');
  const campos2 = await p2.evaluate(() => [...document.querySelectorAll('#modal-evento .wa-campos button')].map((b) => b.textContent));
  verificar('E12 no convite comum não aparecem os campos da contagem', ['Nome', 'Link do convite', 'Prazo', 'Data da festa', 'Local', 'Grupo'], campos2);
  await p2.fill(ta, 'Oi {nome}, nos vemos no {local} !');
  await p2.waitForTimeout(300);
  verificar('E13 campo vazio ({local} sem local cadastrado) não deixa espaço sobrando', 'Oi Carla, nos vemos no!', (await p2.locator('#modal-evento .fila-bolha').first().textContent()).trim());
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
