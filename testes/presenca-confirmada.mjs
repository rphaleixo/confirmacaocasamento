// Teste do estado "PRESENÇA CONFIRMADA" no convite: quem já respondeu abre o convite e vê o resumo (não o formulário de novo),
// a capa diz "Presença confirmada", dá para alterar a resposta, e o modo de teste do anfitrião mostra esse estado.
//
//   1. Servidor local rodando (README, "Rodar no computador") com os dados de exemplo.
//   2. PLAYWRIGHT_PATH=<pasta node_modules do Playwright> node testes/presenca-confirmada.mjs [http://localhost:8799]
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
async function api(metodo, caminho, corpo, slug, comAuth = true) {
  const url = BASE + caminho + (slug ? (caminho.includes('?') ? '&' : '?') + 'e=' + slug : '');
  const r = await fetch(url, { method: metodo, headers: Object.assign({ 'content-type': 'application/json' }, comAuth ? { Authorization: AUTH } : {}), body: corpo ? JSON.stringify(corpo) : undefined });
  return Object.assign({}, await r.json().catch(() => ({})), { _http: r.status });
}
const sufixo = Math.random().toString(36).slice(2, 7);
const slug = 'pc-' + sufixo;
const dataDaquiA = (n) => { const h = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number); return new Date(Date.UTC(h[0], h[1] - 1, h[2] + n)).toISOString().slice(0, 10) + 'T16:00:00-03:00'; };

// estado da página do convite: formulário, resumo, botão da capa, etiqueta do prazo e barra fixa
const estado = (p) => p.evaluate(() => {
  const vis = (id) => { const e = document.getElementById(id); return !!e && !e.hidden && !!e.getClientRects().length; };
  return { formulario: vis('rsvpForm'), resumo: vis('rsvpSucesso'), titulo: (document.getElementById('rsvpSucessoTexto').textContent || '').trim(), botao: document.getElementById('heroCta').textContent.trim(),
    etiqueta: document.getElementById('deadlineChip').textContent.trim(), alterar: vis('rsvpAlterar'), barra: document.getElementById('sticky').classList.contains('show') };
});

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  await api('POST', '/api/admin/eventos', { nome: 'Presença ' + sufixo, slug, tipo: 'casamento', nomes: { primeiro: 'Ana', segundo: 'Beto' } });
  await api('POST', '/api/admin/conteudo', { 'hero.data_iso': dataDaquiA(40), 'hero.data_display': '12 de junho de 2027', 'hero.prazo_iso': dataDaquiA(20).replace('16:00:00', '23:59:00'), 'hero.prazo_display': '15 de maio' }, slug);
  await api('POST', '/api/admin/publicacao', { publicado: true }, slug);
  const codigo = 'P' + sufixo.toUpperCase();
  await api('POST', '/api/admin/grupos', { nomeGrupo: 'Família Souza', codigo }, slug);
  for (const n of ['Carla Souza', 'Davi Souza']) await api('POST', '/api/admin/convidados', { nome: n, telefone: '(41) 99999-3001', codigoGrupo: codigo, tipo: 'adulto' }, slug);
  const ids = ((await api('GET', '/api/admin/painel', null, slug)).convidados || []).map((c) => c.id);
  const responder = (r) => api('POST', '/api/rsvp', { codigo, responsavel: 'Carla', contatoResponsavel: '(41) 99999-3001', respostas: ids.map((id, i) => ({ id, resposta: r[i] })) }, null, false);
  const convite = BASE + '/e/' + slug + '/?c=' + codigo;

  for (const [largura, altura] of [[390, 844], [1366, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: largura, height: altura } });
    const p = await ctx.newPage();
    const erros = []; p.on('pageerror', (e) => erros.push(e.message));

    if (largura === 390) {
      await api('POST', '/api/admin/confirmar', { ids, resposta: '' }, slug); // começa sem resposta
      await p.goto(convite); await p.waitForTimeout(2500);
      const antes = await estado(p);
      verificar('C1 sem resposta: formulário e "Confirmar Presença" na capa', { formulario: true, resumo: false, botao: true, etiqueta: 'confirme até 15 de maio' }, { formulario: antes.formulario, resumo: antes.resumo, botao: /^Confirmar Presença/.test(antes.botao), etiqueta: antes.etiqueta });
    }

    await responder(['sim', 'sim']);
    await p.goto(convite); await p.waitForTimeout(2500);
    const conf = await estado(p);
    verificar('C2 (' + largura + ' px) quem já confirmou abre o convite no estado "Presença confirmada"', { formulario: false, resumo: true, titulo: true, botao: 'Presença confirmada', etiqueta: 'Você confirmou presença · pode mudar até 15 de maio', alterar: true, barra: false },
      { formulario: conf.formulario, resumo: conf.resumo, titulo: /^Presença confirmada/.test(conf.titulo), botao: conf.botao, etiqueta: conf.etiqueta, alterar: conf.alterar, barra: conf.barra });
    const resumo = await p.evaluate(() => [...document.querySelectorAll('#rsvpResumo li')].map((li) => li.textContent));
    verificar('C3 (' + largura + ' px) o resumo mostra a resposta de cada pessoa', ['Carla Souza · Vai', 'Davi Souza · Vai'], resumo);
    if (CAPTURAS) { mkdirSync(CAPTURAS, { recursive: true }); await p.screenshot({ path: CAPTURAS + '/presenca-capa-' + largura + '.png' }); await p.locator('#rsvpSucesso').scrollIntoViewIfNeeded(); await p.screenshot({ path: CAPTURAS + '/presenca-resumo-' + largura + '.png' }); }

    if (largura === 390) {
      // alterar: volta ao formulário com as respostas marcadas; mudar para "não" pela própria página atualiza a capa
      await p.click('#rsvpAlterar'); await p.waitForTimeout(500);
      const marcadas = await p.evaluate(() => [...document.querySelectorAll('#rsvpListaConvidados .rsvp-op.sim input')].map((i) => i.checked));
      verificar('C4 "Alterar minha resposta" volta ao formulário com as respostas já marcadas', { formulario: true, marcadas: [true, true] }, { formulario: (await estado(p)).formulario, marcadas });
      for (let i = 0; i < 2; i++) await p.locator('.rsvp-pessoa').nth(i).locator('.rsvp-op.nao').click();
      await p.fill('#rsvpResponsavel', 'Carla Souza'); await p.fill('#rsvpContato', '41999993001');
      await p.click('#rsvpSubmitBtn'); await p.waitForTimeout(400);
      await p.click('#rsvpNinguemEnviar'); await p.waitForTimeout(1500);
      const naoVao = await estado(p);
      verificar('C5 depois de responder "não" pela página, a capa deixa de dizer "Presença confirmada"', { resumo: true, botao: 'Ver minha resposta', titulo: true }, { resumo: naoVao.resumo, botao: naoVao.botao, titulo: /vamos sentir sua falta/.test(naoVao.titulo) });
      // e confirmar de novo pela página muda a capa na hora, sem recarregar
      await p.click('#rsvpAlterar'); await p.waitForTimeout(400);
      await p.click('#rsvpTodos'); await p.click('#rsvpSubmitBtn'); await p.waitForTimeout(400);
      await p.click('#rsvpNinguemEnviar'); await p.waitForTimeout(1500);
      verificar('C6 confirmar pela página muda a capa para "Presença confirmada" na hora', 'Presença confirmada', (await estado(p)).botao);
      const guardado = ((await api('GET', '/api/admin/painel', null, slug)).convidados || []).map((c) => c.resposta);
      verificar('C7 as respostas foram gravadas', ['sim', 'sim'], guardado);

      // modo de teste do anfitrião: opção "Presença confirmada" na faixa
      const adm = await ctx.newPage();
      await adm.goto(BASE + '/admin/?e=' + slug + '#painel');
      await adm.evaluate((s) => localStorage.setItem('rsvp-assist-visto:' + s, '1'), slug);
      await adm.fill('#loginUsuario', USER); await adm.fill('#loginSenha', PASS); await adm.locator('label', { hasText: 'Continuar conectado' }).click().catch(() => {}); await adm.click('#loginBtn');
      await adm.waitForSelector('#app:not([hidden])'); await adm.waitForTimeout(1200);
      const teste = await ctx.newPage();
      await teste.goto(BASE + '/e/' + slug + '/teste?ver=confirmado'); await teste.waitForTimeout(3000);
      const t = await estado(teste);
      const faixa = await teste.evaluate(() => [...document.querySelectorAll('.faixa-teste .ft-opcoes a')].map((a) => a.textContent + (a.classList.contains('on') ? '*' : '')));
      verificar('C8 o modo de teste tem "Presença confirmada" e mostra esse estado', { faixa: ['Link pessoal', 'Presença confirmada*', 'Prazo encerrado', 'Link sem código'], resumo: true, botao: 'Presença confirmada' }, { faixa, resumo: t.resumo, botao: t.botao });
    }
    if (erros.length) resultados.push({ cenario: 'C9 (' + largura + ' px) erros de página', esperado: [], obtido: erros.slice(0, 3), ok: false });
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
