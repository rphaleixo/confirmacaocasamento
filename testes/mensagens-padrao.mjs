// Teste dos TEXTOS PADRÃO das mensagens (convite, lembrete do prazo e "Faltam X dias"): cada um tem o próprio campo guardado,
// editável no Painel (Mensagens padrão) e usado pela janela de envio, que também pode guardar o texto como padrão.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/mensagens-padrao.mjs [http://localhost:8799]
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
const slug = 'msgp-' + sufixo;
const dataDaquiA = (n) => { const h = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(h[0], h[1] - 1, h[2] + n)).toISOString().slice(0, 10) + 'T16:00:00-03:00'; };
const guardado = async () => (await (await fetch(BASE + '/api/conteudo?e=' + slug, { headers: { Authorization: AUTH } })).json());

async function entrar(ctx, hash) {
  const p = await ctx.newPage();
  const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto(BASE + '/admin/?e=' + slug + '#' + hash);
  await p.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), slug);
  if (await p.locator('#loginUsuario').isVisible().catch(() => false)) { await p.fill('#loginUsuario', USER); await p.fill('#loginSenha', PASS); await p.click('#loginBtn'); }
  await p.waitForSelector('#app:not([hidden])'); await p.waitForTimeout(2000);
  return { p, erros };
}
const abrirCartao = async (p) => { await p.evaluate(() => { const d = document.getElementById('p-config'); d.open = true; d.scrollIntoView(); }); await p.waitForTimeout(300); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  await api('POST', '/api/admin/eventos', { nome: 'Mensagens ' + sufixo, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  await api('POST', '/api/admin/conteudo', { 'hero.data_iso': dataDaquiA(15), 'hero.data_display': '12 de junho de 2027' }, slug);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const codigo = 'M' + sufixo.toUpperCase();
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Souza', codigo }, slug);
  await api('POST', '/api/admin/convidados', { nome: 'Carla Souza', telefone: '(41) 99999-2001', codigoGrupo: codigo, tipo: 'adulto' }, slug);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => { window.open = () => ({ focus() {} }); });
  let { p, erros } = await entrar(ctx, 'painel');
  await abrirCartao(p);
  const cartao = await p.evaluate(() => ({
    titulo: document.querySelector('#p-config summary').textContent.replace(/\s+/g, ' ').trim(),
    abas: [...document.querySelectorAll('[data-msg-tipo]')].map((b) => b.textContent),
    editores: ['cfg-mensagem', 'cfg-mensagem-lembrete', 'cfg-mensagem-contagem'].map((id) => !!document.getElementById(id).closest('.wa-editor')),
    sugeridoLembrete: document.getElementById('cfg-mensagem-lembrete').value === '',
  }));
  verificar('M1 o Painel tem "Mensagens padrão" com os três tipos, cada um com o editor', { titulo: true, abas: ['Convite', 'Lembrete do prazo', 'Faltam X dias'], editores: [true, true, true], sugeridoLembrete: true }, { titulo: cartao.titulo.startsWith('Mensagens padrão e meta de convidados'), abas: cartao.abas, editores: cartao.editores, sugeridoLembrete: cartao.sugeridoLembrete });

  // lembrete vazio: a prévia mostra o texto sugerido
  await p.click('#cfg-tab-lembrete'); await p.waitForTimeout(200);
  verificar('M2 lembrete em branco mostra o texto sugerido na prévia', true, (await p.locator('#cfg-previa').textContent()).startsWith('Oi Carla! Falta pouco para o prazo'));
  // lembrete sem {link} não salva
  await p.fill('#cfg-mensagem-lembrete', 'Oi {nome}, responde aí!');
  await p.click('#cfg-tab-convite'); await p.click('#cfg-btn'); await p.waitForTimeout(500);
  verificar('M3 lembrete sem {link} não é salvo e a tela volta para a aba dele', { aviso: true, aba: 'true', salvo: undefined }, { aviso: /Inclua \{link\} na mensagem do lembrete/.test(await p.locator('#cfg-msg').textContent()), aba: await p.getAttribute('#cfg-tab-lembrete', 'aria-selected'), salvo: (await guardado())['config.mensagem_lembrete'] });
  // salvar os três
  await p.fill('#cfg-mensagem-lembrete', 'Oi {nome}! *Falta pouco*: responda até {prazo}. {link}');
  await p.click('#cfg-tab-contagem');
  await p.fill('#cfg-mensagem-contagem', '_{faltam}_ para o casamento, {nome}! {link}');
  await p.waitForTimeout(200);
  verificar('M4 a prévia da contagem usa os dias de verdade e a formatação', '<i>Faltam 15 dias</i> para o casamento, Carla! ', (await p.locator('#cfg-previa').innerHTML()).split('<span')[0]);
  if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.locator('#p-config').scrollIntoViewIfNeeded(); await p.screenshot({ path: CAPTURAS + '/mensagens-padrao-390.png' }); }
  await p.click('#cfg-btn'); await p.waitForTimeout(1200);
  const g1 = await guardado();
  verificar('M5 salvar grava cada texto no próprio campo', { lembrete: 'Oi {nome}! *Falta pouco*: responda até {prazo}. {link}', contagem: '_{faltam}_ para o casamento, {nome}! {link}' }, { lembrete: g1['config.mensagem_lembrete'], contagem: g1['config.mensagem_contagem'] });
  const painelApi = await api('GET', '/api/admin/painel', null, slug);
  verificar('M6 a API do painel devolve os três textos', { lembrete: true, contagem: true }, { lembrete: painelApi.mensagemLembrete === g1['config.mensagem_lembrete'], contagem: painelApi.mensagemContagem === g1['config.mensagem_contagem'] });

  // a janela de envio começa com o texto padrão de cada tipo
  await p.close();
  ({ p, erros } = await entrar(ctx, 'respostas'));
  await p.evaluate(() => document.getElementById('rs-lembrar').click());
  await p.waitForSelector('#modal-evento .wa-editor textarea'); await p.waitForTimeout(300);
  verificar('M7 "Lembrar quem não respondeu" começa com o lembrete padrão guardado', 'Oi {nome}! *Falta pouco*: responda até {prazo}. {link}', await p.locator('#modal-evento .wa-editor textarea').inputValue());
  await p.getByRole('button', { name: 'Cancelar' }).click(); await p.waitForTimeout(500);
  await p.evaluate(() => document.getElementById('rs-contagem').click());
  await p.waitForSelector('#modal-evento .fila-contagem img', { timeout: 20000 });
  verificar('M8 "Avisar quantos dias faltam" começa com o texto padrão da contagem', '_{faltam}_ para o casamento, {nome}! {link}', await p.locator('#modal-evento .wa-editor textarea').inputValue());
  await p.getByRole('button', { name: 'Cancelar' }).click(); await p.waitForTimeout(500);

  // guardar como padrão a partir do envio, para uma pessoa (convite)
  await p.locator('#tab-respostas .rs-linha', { hasText: 'Carla Souza' }).first().locator('button', { hasText: 'WhatsApp' }).click();
  await p.waitForSelector('#modal-evento .wa-editor textarea');
  await p.fill('#modal-evento .wa-editor textarea', 'Oi {nome}, sem link');
  await p.locator('label[for=fila-guardar]').click();
  await p.locator('#me-foot button', { hasText: /^Continuar/ }).click(); await p.waitForTimeout(700);
  verificar('M9 o convite só vira padrão com {link} (aviso e nada gravado)', { naTela: true, gravado: false }, { naTela: await p.locator('#modal-evento .wa-editor').isVisible(), gravado: (await guardado())['config.mensagem_template'] === 'Oi {nome}, sem link' });
  await p.fill('#modal-evento .wa-editor textarea', 'Olá {nome}! Seu convite: {link}');
  await irParaConfirmacao(p);
  await p.locator('#me-foot button.prim', { hasText: /^Ir para o WhatsApp/ }).click(); await p.waitForTimeout(1200); // o padrão é guardado ao ir para o WhatsApp
  verificar('M10 "Guardar como padrão do convite" grava no mesmo campo do Painel', 'Olá {nome}! Seu convite: {link}', (await guardado())['config.mensagem_template']);
  await p.close();
  ({ p, erros } = await entrar(ctx, 'painel'));
  await abrirCartao(p);
  verificar('M11 o Painel mostra o novo padrão do convite', 'Olá {nome}! Seu convite: {link}', await p.locator('#cfg-mensagem').inputValue());
  if (erros.length) resultados.push({ cenario: 'M12 erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
  await ctx.close();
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
