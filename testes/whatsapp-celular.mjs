// Teste do ENVIO PELO WHATSAPP CONFORME O APARELHO: no celular (Android, iPhone, iPad) cada envio abre o aplicativo do WhatsApp,
// sem a escolha "Como enviar"; no computador continua a escolha entre WhatsApp Web e o aplicativo.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/whatsapp-celular.mjs [http://localhost:8799]
//
// Só roda em localhost: ele CRIA eventos de teste (a API não apaga eventos).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:8799';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Recusado: este teste só roda contra localhost.'); process.exit(2); }
const USER = process.env.ADMIN_USER || 'mestre', PASS = process.env.ADMIN_PASSWORD || 'senha123';
const AUTH = 'Basic ' + Buffer.from(USER + ':' + PASS).toString('base64');
const CAPTURAS = process.env.CAPTURAS || '';
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT_PATH || import.meta.url)('playwright');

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
const slug = 'cel-' + sufixo;

// guarda, sem sair da página, o que seria aberto: links "whatsapp://" (clique) e abas novas (window.open)
const espiao = () => {
  window.__aberto = [];
  const clicar = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (/^whatsapp:/.test(this.href)) { window.__aberto.push(this.href); return; } return clicar.call(this); };
  const abrir = window.open;
  window.open = function (u) { if (/whatsapp/.test(String(u))) { window.__aberto.push(String(u)); return { focus() {} }; } return abrir.apply(window, arguments); };
};
async function abrirFila(contexto, metodoGuardado) {
  const ctx = await browser.newContext(contexto);
  await ctx.addInitScript(espiao);
  const p = await ctx.newPage();
  const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(BASE + '/admin/?e=' + slug + '#respostas');
  await p.evaluate(([s, m]) => { localStorage.setItem('rsvp-assist-visto:' + s, '1'); if (m) localStorage.setItem('fila-metodo', m); }, [slug, metodoGuardado]);
  await p.fill('#loginUsuario', USER); await p.fill('#loginSenha', PASS); await p.click('#loginBtn');
  await p.waitForSelector('#app:not([hidden])'); await p.waitForTimeout(2000);
  await p.evaluate(() => document.getElementById('btn-fila').click());
  await p.waitForSelector('#modal-evento .wa-editor', { timeout: 15000 }); await p.waitForTimeout(400);
  const passos = await p.locator('#me-passos .md-passo').allTextContents();
  await irParaConfirmacao(p);
  const tela = await p.evaluate(() => ({
    comoEnviar: [...document.querySelectorAll('#modal-evento .rot')].some((l) => l.textContent === 'Como enviar'),
    intro: /Volte para este navegador para mandar a próxima/.test((document.querySelector('#modal-evento .fila-volta') || {}).textContent || ''),
  }));
  await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(900);
  const aberto = (await p.evaluate(() => window.__aberto))[0] || '';
  // depois de abrir a primeira, a tela pede para voltar e mandar a próxima
  const aviso = ((await p.locator('#modal-evento .fila-volta.forte').textContent().catch(() => '')) || '').trim();
  if (CAPTURAS && contexto.userAgent && /iPhone/.test(contexto.userAgent)) { mkdirSync(CAPTURAS, { recursive: true }); }
  await ctx.close();
  return { tela, aberto, erros, passos, aviso };
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  await api('POST', '/api/admin/eventos', { nome: 'Celular ' + sufixo, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  const codigo = 'C' + sufixo.toUpperCase();
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Souza', codigo }, slug);
  await api('POST', '/api/admin/convidados', { nome: 'Carla Souza', telefone: '(21) 96667-8444', codigoGrupo: codigo, tipo: 'adulto' }, slug);
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Lima', codigo: codigo + 'L' }, slug);
  await api('POST', '/api/admin/convidados', { nome: 'Davi Lima', telefone: '(21) 97777-1212', codigoGrupo: codigo + 'L', tipo: 'adulto' }, slug);

  const APARELHOS = [['Android (Pixel 7)', devices['Pixel 7']], ['iPhone 13', devices['iPhone 13']], ['iPad (iPad Pro 11)', devices['iPad Pro 11']]];
  for (const [nome, dev] of APARELHOS) {
    const r = await abrirFila(Object.assign({}, dev), 'web'); // mesmo com "WhatsApp Web" guardado de outro uso, o celular usa o aplicativo
    verificar('W1 ' + nome + ': passos Mensagem › Destinatários › Confirmação; na confirmação, sem "Como enviar" e com o aviso de voltar para o navegador', { passos: ['1. Mensagem', '2. Destinatários', '3. Confirmação'], comoEnviar: false, intro: true }, { passos: r.passos, ...r.tela });
    verificar('W2 ' + nome + ': "Ir para o WhatsApp" abre o aplicativo (whatsapp://) com telefone e texto', true, /^whatsapp:\/\/send\?phone=55219\d{8}&text=.+/.test(r.aberto));
    verificar('W2b ' + nome + ': depois do primeiro envio, a tela pede para voltar e mandar a próxima', true, /^Enviou para .+\? Então siga para a próxima\..*volte para este navegador/.test(r.aviso));
    if (r.erros.length) resultados.push({ cenario: 'W3 ' + nome + ': erros de página', esperado: [], obtido: r.erros.slice(0, 3), ok: false });
  }
  const pc = await abrirFila({ viewport: { width: 1366, height: 800 } }, null);
  verificar('W4 computador: continua a escolha "Como enviar" e o aviso fala em voltar para esta aba', { comoEnviar: true, intro: false, aba: true }, { ...pc.tela, aba: /volte para esta aba/.test(pc.aviso) });
  verificar('W5 computador, padrão: abre o WhatsApp Web', true, /^https:\/\/web\.whatsapp\.com\/send\?phone=55219\d{8}&text=/.test(pc.aberto));
  const pcApp = await abrirFila({ viewport: { width: 1366, height: 800 } }, 'app');
  verificar('W6 computador com "Aplicativo do WhatsApp" escolhido: abre o aplicativo', true, /^whatsapp:\/\/send\?phone=55219\d{8}/.test(pcApp.aberto));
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
