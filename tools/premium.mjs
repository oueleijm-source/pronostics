// Prono OIJM — outil Premium (aucun secret dans ce fichier).
// Le registre privé (codes, historique, dernier contenu) est un fichier JSON PRIVÉ, jamais publié sur GitHub.
//   node tools/premium.mjs auto     <index.html> <secret.json> <payload.json>   contenu calculé du jour (+ ticket ajouté au bilan)
//   node tools/premium.mjs seal     <index.html> <secret.json> [payload.json]   chiffre le contenu pour les codes actifs
//      (le nom et le numéro masqué du titulaire sont chiffrés avec chaque code et affichés dans son Premium)
//   node tools/premium.mjs newcode  <secret.json> <essai|jour|semaine|mois> [nom] [--tel 07…] [--force]   crée un code (puis lancer seal)
//      essai = 2 jours, un seul par numéro WhatsApp (refusé si le numéro a déjà eu un essai, sauf --force)
//   node tools/premium.mjs revoke   <secret.json> <CODE>                        désactive un code (puis lancer seal)
//   node tools/premium.mjs list     <secret.json>                               liste les codes
import fs from 'node:fs';
const { subtle } = globalThis.crypto;
const IT = 150000;
const DAYS = { essai: 2, jour: 1, semaine: 7, mois: 30, permanent: 36500 };
const tel = s => { const d = String(s || '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-10) : ''; };
// 0757510559 → « 07 •• •• 05 59 » : assez pour reconnaître l'abonné, sans afficher tout le numéro.
const maskTel = t => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 8 ? `${d.slice(0, 2)}\u00a0••\u00a0••\u00a0${d.slice(-4, -2)}\u00a0${d.slice(-2)}` : ''; };
const ALPH ='23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const b64 = u => Buffer.from(u).toString('base64');
const enc = s => new TextEncoder().encode(s);
const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const rnd = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const readJ = (p, d) => fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : d;
const writeJ = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 1));
const blank = () => ({ codes: [], hist: [], last: null });

async function idOf(code) { const h = new Uint8Array(await subtle.digest('SHA-256', enc('oijm:' + norm(code)))); return [...h].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 4); }
function newCode() { const r = rnd(12); let s = ''; for (const x of r) s += ALPH[x % ALPH.length]; return `OIJM-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`; }

async function seal(indexPath, secretPath, payloadPath) {
  const sec = readJ(secretPath, blank());
  const payload = payloadPath ? readJ(payloadPath) : sec.last;
  if (!payload) throw new Error('Aucun contenu à chiffrer (lancez auto d\'abord).');
  sec.last = payload;
  const K = rnd(32), iv = rnd(12);
  const key = await subtle.importKey('raw', K, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc(JSON.stringify(payload))));
  const now = Date.now(), keys = [];
  for (const c of sec.codes) {
    if (c.revoked || new Date(c.exp).getTime() <= now) continue;
    const s = rnd(16), kiv = rnd(12);
    const base = await subtle.importKey('raw', enc(norm(c.code)), 'PBKDF2', false, ['deriveKey']);
    const kek = await subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: IT, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    // Clé de contenu (32 octets) + titulaire du code ({n: nom, t: numéro masqué}), chiffrés ensemble pour ce seul code.
    const who = (c.name || c.tel) ? enc(JSON.stringify({ n: c.name || '', t: maskTel(c.tel) })) : new Uint8Array(0);
    const blob = new Uint8Array(32 + who.length); blob.set(K); blob.set(who, 32);
    const w = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: kiv }, kek, blob));
    keys.push({ id: await idOf(c.code), s: b64(s), iv: b64(kiv), ct: b64(w), exp: c.exp, plan: c.plan });
  }
  keys.sort(() => Math.random() - .5);
  const prem = { v: 1, it: IT, iv: b64(iv), ct: b64(ct), keys };
  let html = fs.readFileSync(indexPath, 'utf8');
  const re = /const PREM=[^\n]*;\n/;
  if (!re.test(html)) throw new Error('Ligne const PREM introuvable dans ' + indexPath);
  html = html.replace(re, 'const PREM=' + JSON.stringify(prem) + ';\n');
  fs.writeFileSync(indexPath, html);
  writeJ(secretPath, sec);
  console.log(`Scellé : ${keys.length} code(s) actif(s), contenu du ${payload.date}.`);
}

async function auto(indexPath, secretPath, outPath) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(fs.readFileSync(indexPath, 'utf8'), { runScripts: 'dangerously', url: 'https://x.test/', beforeParse(w) { w.scrollTo = () => {}; } });
  await new Promise(r => setTimeout(r, 400));
  const A = dom.window.__api;
  if (!A) throw new Error('window.__api absent');
  const D = A.allDay().filter(d => !/confirmer/.test(d.note || ''));
  const comp = d => d.l.n;
  // Ticket : meilleurs paris entre 62 et 85 %, un par match
  const cands = D.map(d => {
    const list = (d.sp === 'foot' || d.sp === 'euro') ? [A.safeCands(d.r, d.h, d.a)] : [A.osafe(d.r, d.h, d.a)];
    const c = list[0]; return { sp: d.sp, comp: comp(d), tm: d.tm, h: d.h, a: d.a, bet: c[0], p: c[1] };
  }).filter(c => c.p >= 0.90).sort((x, y) => y.p - x.p);
  let sel = cands.slice(0, 3); let p = sel.reduce((s, x) => s * x.p, 1);
  if (p < 0.40) { sel = cands.slice(0, 2); p = sel.reduce((s, x) => s * x.p, 1); }
  const ticket = sel.length >= 2 ? { sel, p } : { sel: [], p: 0 };
  // Grandes affiches : les 5 plus belles affiches de chaque sport (deux équipes fortes et proches)
  const pct = x => Math.round(x * 100) + ' %', dec = x => x.toFixed(2).replace('.', ',');
  const str = (d, i) => { const t = d.l.t[i]; if (d.sp === 'coupe') return Math.log(i === d.hx ? d.r.sH : d.r.sA); if (d.sp === 'tennis') return t[1]; if (d.sp === 'badminton') return 1000 * Math.log10(t[1]); return d.sp === 'foot' ? ((t[2] - t[3]) + (t[5] - t[6])) / Math.max(1, t[1] + t[4]) : (t[2] - t[3]) / Math.max(1, t[1]); };
  const score = d => { const x = str(d, d.hx), y = str(d, d.ax); return x + y - 0.5 * Math.abs(x - y); };
  const an = [];
  for (const sp of ['foot', 'coupe', 'euro', 'basket', 'hockey', 'tennis', 'badminton']) {
    const S = D.filter(d => d.sp === sp && d.hx != null && d.ax != null).sort((x, y) => score(y) - score(x)).slice(0, 5);
    for (const d of S) {
      const r = d.r, o = { sp, h: d.h, a: d.a, comp: comp(d), tm: d.tm, forme: '', h2h: '', abs: '', but: [] };
      if (sp === 'tennis' || sp === 'badminton') {
        const pk = A.opicks(r, d.h, d.a), U = sp === 'tennis' ? ['set', 'sets', 'jeux'] : ['jeu', 'jeux', 'points'];
        o.xg = sp === 'tennis' ? r.tot.toFixed(1).replace('.', ',') : String(Math.round(r.tot));
        o.txt = `Selon le modèle : victoire ${d.h} ${pct(r.p1)}, victoire ${d.a} ${pct(r.p2)}. Premier ${U[0]} pour ${r.pset >= .5 ? d.h : d.a} (${pct(Math.max(r.pset, 1 - r.pset))}). Match en ${sp === 'tennis' && r.bo === 5 ? '5 sets' : '3 ' + U[1]} : ${pct(r.deci)}.`;
        o.scores = r.ss.slice().sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, p]) => [+k[0], +k[2], +p.toFixed(4)]);
        o.pick = pk[0][0] + ' (' + pct(pk[0][1]) + ')';
      } else if (sp === 'basket') {
        const pk = A.opicks(r, d.h, d.a);
        o.xg = Math.round(r.ph) + ' – ' + Math.round(r.pa) + ' pts';
        o.txt = `Selon le modèle : victoire ${d.h} ${pct(r.p1)}, victoire ${d.a} ${pct(r.p2)}. Écart prévu ${Math.abs(Math.round(r.mu))} pts pour ${r.fav === 1 ? d.h : d.a}, total attendu ≈ ${Math.round(r.tot)} pts.`;
        o.pick = pk[0][0] + ' (' + pct(pk[0][1]) + ')';
      } else if (sp === 'hockey') {
        const pk = A.opicks(r, d.h, d.a);
        o.xg = dec(r.lh) + ' – ' + dec(r.la);
        o.txt = `Selon le modèle (60 min) : ${d.h} ${pct(r.p1)}, nul ${pct(r.px)}, ${d.a} ${pct(r.p2)}. Vainqueur prolongation incluse : ${d.h} ${pct(r.w1)}, ${d.a} ${pct(r.w2)}. Plus de 5,5 buts : ${pct(r.ov[2][1])}.`;
        o.scores = r.top.slice(0, 3).map(t => [t[0], t[1], +t[2].toFixed(4)]);
        o.pick = pk[0][0] + ' (' + pct(pk[0][1]) + ')';
      } else {
        const pk = A.picks(r, d.h, d.a);
        o.xg = dec(r.lh) + ' – ' + dec(r.la);
        o.txt = `Selon le modèle : victoire ${d.h} ${pct(r.p1)}, nul ${pct(r.px)}, victoire ${d.a} ${pct(r.p2)}. Les deux équipes marquent : ${pct(r.btts)}. Plus de 2,5 buts : ${pct(r.ov[2][1])}.`;
        if (sp === 'coupe' && !r.leg) o.txt += ` Qualification (prolongation et tirs au but compris) : ${d.h} ${pct(r.q1)}, ${d.a} ${pct(r.q2)}.`;
        o.scores = r.top.slice(0, 3).map(t => [t[0], t[1], +t[2].toFixed(4)]);
        o.pick = pk[0][0] + ' (' + pct(pk[0][1]) + ')';
      }
      an.push(o);
    }
  }
  const sec = readJ(secretPath, blank());
  const F = A.FIX;
  if (ticket.sel.length && !sec.hist.some(x => x.d === F.label)) sec.hist.push({ d: F.label, date: F.date, sel: ticket.sel.map(s => ({ bet: s.bet, h: s.h, a: s.a, comp: s.comp })), p: +ticket.p.toFixed(4), odd: null, res: null });
  const payload = { date: F.date, label: F.label, ticket, vb: [], vbNote: '', an,
    bilan: { since: '2 décembre 2026', hist: sec.hist.slice(-60), note: '' } };
  writeJ(secretPath, sec); writeJ(outPath, payload);
  dom.window.close();
  console.log(`Contenu ${F.date} : ticket ${ticket.sel.length} sélection(s) (${(ticket.p * 100).toFixed(1)} %), ${an.length} analyse(s).`);
}

const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'seal') await seal(a[0], a[1], a[2]);
else if (cmd === 'auto') await auto(a[0], a[1], a[2]);
else if (cmd === 'newcode') {
  const sec = readJ(a[0], blank()), plan = a[1]; if (!DAYS[plan]) throw new Error('Formule : essai, jour, semaine ou mois');
  const rest = a.slice(2), force = rest.includes('--force'), ti = rest.indexOf('--tel');
  let te = ti; if (ti >= 0) while (te + 1 < rest.length && /^[\d+ .-]+$/.test(rest[te + 1])) te++;
  const t = ti >= 0 ? tel(rest.slice(ti + 1, te + 1).join('')) : '';
  const name = rest.filter((x, i) => x !== '--force' && (ti < 0 || i < ti || i > te)).join(' ');
  if (plan === 'essai') {
    if (!t) throw new Error('Pour un essai, indiquez le numéro WhatsApp : --tel 07XXXXXXXX');
    const prev = sec.codes.find(c => c.tel === t);
    if (prev && !force) { console.log(`REFUSÉ : le numéro ${t} a déjà eu un code (${prev.plan}, ${prev.name || 'sans nom'}, créé le ${prev.created.slice(0, 10)}). Relancez avec --force pour l'accorder quand même.`); process.exit(2); }
  }
  const code = newCode(), now = new Date();
  sec.codes.push({ code, plan, name, tel: t, created: now.toISOString(), exp: new Date(now.getTime() + DAYS[plan] * 864e5).toISOString() });
  writeJ(a[0], sec); console.log(code);
} else if (cmd === 'revoke') {
  const sec = readJ(a[0], blank()); const c = sec.codes.find(x => norm(x.code) === norm(a[1])); if (!c) throw new Error('Code inconnu');
  c.revoked = true; writeJ(a[0], sec); console.log('Révoqué : ' + c.code);
} else if (cmd === 'list') {
  const sec = readJ(a[0], blank()), now = Date.now();
  for (const c of sec.codes) console.log([c.code, c.plan, c.name, c.tel || '', c.revoked ? 'RÉVOQUÉ' : new Date(c.exp) > now ? 'actif' : 'expiré', c.exp].join(' | '));
} else console.log('Commandes : auto, seal, newcode, revoke, list');
