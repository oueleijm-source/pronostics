// Prono OIJM — résultats des pronostics (gagné / perdu).
//   node tools/results.mjs snapshot <index.html> <snap.json>            pronostics du jour tels qu'affichés (à lancer sur le fichier de la veille, AVANT de le mettre à jour)
//   node tools/results.mjs grade <snap.json> <scores.json> <index.html>  note chaque pari avec les scores réels et écrit const PREV=… dans index.html
// scores.json : { "Domicile|Extérieur": { ... } } (ou "Compétition|Domicile|Extérieur" si deux matchs portent les mêmes noms) avec selon le sport :
//   foot / coupes d'Europe : {"s":[2,1]}  (score à 90 min)        coupes nationales : {"s":[1,1],"q":"h"|"a"} (q = qualifié)
//   hockey : {"s":[2,2],"f":[3,2]} (s = 60 min, f = score final avec prolongation/tirs au but)
//   basket : {"s":[110,104]} (score final, prolongation comprise)
//   tennis : {"sets":[2,1],"g":[16,14]} (g = jeux gagnés)        badminton : {"sets":[2,1],"pts":[58,51]}
//   match annulé, reporté ou abandonné : {"x":1}       facultatif : "txt" pour le score affiché (ex. "6-4 3-6 6-3")
import fs from 'node:fs';
const num = s => +String(s).replace(',', '.');
const readJ = p => JSON.parse(fs.readFileSync(p, 'utf8'));

export function grade(bet, m, sc) {
  if (!sc) return null; if (sc.x) return 'a';
  const H = m.h, A = m.a, side = n => n === H ? 0 : n === A ? 1 : -1;
  const S = sc.s, sets = sc.sets, rk = m.sp === 'tennis' || m.sp === 'badminton';
  const W = (arr, i) => arr && i >= 0 ? (arr[i] > arr[1 - i] ? 'g' : 'p') : null;
  const ok = b => b == null ? null : b ? 'g' : 'p';
  let r;
  if ((r = bet.match(/^Qualification (.+)$/))) { const i = side(r[1]); return i < 0 || !sc.q ? null : ok((sc.q === 'h' ? 0 : 1) === i); }
  if ((r = bet.match(/^Victoire (.+?) \(prol\. incl\.\)$/))) return W(sc.f || S, side(r[1]));
  if ((r = bet.match(/^Victoire (.+)$/))) return W(rk ? sets : S, side(r[1]));
  if ((r = bet.match(/^(.+) ou nul(?: \(60 min\))?$/))) { const i = side(r[1]); return i < 0 || !S ? null : ok(S[i] >= S[1 - i]); }
  if ((r = bet.match(/^Nul ou (.+?)(?: \(60 min\))?$/))) { const i = side(r[1]); return i < 0 || !S ? null : ok(S[i] >= S[1 - i]); }
  if (bet === 'Pas de match nul') return S ? ok(S[0] !== S[1]) : null;
  if (bet === 'Les deux marquent') return S ? ok(S[0] > 0 && S[1] > 0) : null;
  if (bet === 'Pas les deux qui marquent') return S ? ok(!(S[0] > 0 && S[1] > 0)) : null;
  if ((r = bet.match(/^(Plus|Moins) de ([\d,]+) (buts?|points|jeux)$/))) {
    const v = r[3] === 'jeux' ? sc.g : r[3] === 'points' && m.sp === 'badminton' ? sc.pts : S; if (!v) return null;
    const t = v[0] + v[1], L = num(r[2]); return ok(r[1] === 'Plus' ? t > L : t < L);
  }
  if ((r = bet.match(/^(.+) gagne au moins un (set|jeu)$/))) { const i = side(r[1]); return i < 0 || !sets ? null : ok(sets[i] >= 1); }
  if ((r = bet.match(/^En (\d) (sets|jeux)$/))) return sets ? ok(sets[0] + sets[1] === +r[1]) : null;
  if ((r = bet.match(/^(.+) \+([\d,]+) (?:(jeux|points) )?\(handicap\)$/))) {
    const i = side(r[1]), v = m.sp === 'tennis' ? sc.g : m.sp === 'badminton' ? sc.pts : S; if (i < 0 || !v) return null;
    return ok(v[i] + num(r[2]) > v[1 - i]);
  }
  if ((r = bet.match(/^(.+) marque$/))) { const i = side(r[1]); return i < 0 || !S ? null : ok(S[i] > 0); }
  return null;
}
function scoreTxt(m, sc) {
  if (!sc) return ''; if (sc.x) return 'annulé / reporté'; if (sc.txt) return sc.txt;
  if (m.sp === 'tennis' || m.sp === 'badminton') return sc.sets ? sc.sets.join('-') + ' en ' + (m.sp === 'tennis' ? 'sets' : 'jeux') : '';
  let t = sc.s ? sc.s.join('-') : '';
  if (sc.f && (sc.f[0] !== sc.s[0] || sc.f[1] !== sc.s[1])) t += ' (' + sc.f.join('-') + ' a.p.)';
  if (sc.q) t += ' · qualifié : ' + (sc.q === 'h' ? m.h : m.a);
  return t;
}

async function snapshot(indexPath, out) {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(fs.readFileSync(indexPath, 'utf8'), { runScripts: 'dangerously', url: 'https://x.test/', beforeParse(w) { w.scrollTo = () => {}; } });
  await new Promise(r => setTimeout(r, 400));
  const A = dom.window.__api, F = A.FIX, D = A.allDay();
  const zone = new Map();
  for (const sp of ['foot', 'coupe', 'euro', 'basket', 'hockey', 'tennis', 'badminton']) {
    const Z = A.zoneLists(D.filter(d => !/confirmer/.test(d.note || '')), sp);
    [...Z.S90.map(x => [x, 1]), ...Z.S75.map(x => [x, 2]), ...(Z.S50 || []).map(x => [x, 3]), ...(Z.S61 || []).map(x => [x, 4])].forEach(([x, z]) => { const k = x.d.h + '|' + x.d.a; zone.set(k, [...(zone.get(k) || []), [x.bet, x.p, z]]); });
  }
  const items = D.map(d => {
    const pk = d.sp === 'foot' ? A.picks(d.r, d.h, d.a) : A.opicks(d.r, d.h, d.a);
    const bets = pk.filter(b => b[1] != null).map(b => ({ bet: b[0], p: +b[1].toFixed(4) }));
    (zone.get(d.h + '|' + d.a) || []).forEach(z => { const e = bets.find(b => b.bet === z[0]); if (e) e.oijm = z[2]; else bets.push({ bet: z[0], p: +z[1].toFixed(4), oijm: z[2] }); });
    return { sp: d.sp, comp: (d.l.c ? d.l.c + ' · ' : '') + d.l.n, tm: d.tm, h: d.h, a: d.a, note: d.note || '', bets };
  });
  fs.writeFileSync(out, JSON.stringify({ date: F.date, label: F.label, items }, null, 1));
  dom.window.close();
  console.log(`Snapshot ${F.date} : ${items.length} matchs, ${items.reduce((s, i) => s + i.bets.length, 0)} paris (${[...zone.values()].flat().filter(z => z[2] === 1).length} zone 90, ${[...zone.values()].flat().filter(z => z[2] === 2).length} zone 75-89, ${[...zone.values()].flat().filter(z => z[2] === 3).length} zone risque, ${[...zone.values()].flat().filter(z => z[2] === 4).length} zone 61-74).`);
}
function gradeAll(snapPath, scoresPath, indexPath) {
  const S = readJ(snapPath), SC = readJ(scoresPath);
  let n = 0, g = 0, missing = [];
  for (const m of S.items) {
    const sc = SC[m.comp + '|' + m.h + '|' + m.a] || SC[m.h + '|' + m.a]; m.score = scoreTxt(m, sc); if (!sc) missing.push(m.h + ' – ' + m.a);
    for (const b of m.bets) { b.res = grade(b.bet, m, sc); if (b.res === 'g' || b.res === 'p') { n++; if (b.res === 'g') g++; } }
  }
  S.items = S.items.filter(m => m.score);
  const html = fs.readFileSync(indexPath, 'utf8'), re = /const PREV=[^\n]*;\n/;
  if (!re.test(html)) throw new Error('Ligne const PREV introuvable');
  fs.writeFileSync(indexPath, html.replace(re, 'const PREV=' + JSON.stringify(S) + ';\n'));
  console.log(`Résultats ${S.date} : ${g}/${n} paris gagnés. Sans score : ${missing.length}${missing.length ? ' (' + missing.join(', ') + ')' : ''}`);
}
const [cmd, ...a] = process.argv.slice(2);
if (cmd === 'snapshot') await snapshot(a[0], a[1]);
else if (cmd === 'grade') gradeAll(a[0], a[1], a[2]);
else if (cmd) console.log('Commandes : snapshot, grade');
