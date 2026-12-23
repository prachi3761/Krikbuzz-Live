// Every number is computed from stored balls. The LLM only picks an intent; filters come from the question text.
export const tally = (balls, key, val) => {
  const t = {}; for (const b of balls) t[b[key]] = (t[b[key]] || 0) + val(b);
  const max = Math.max(0, ...Object.values(t));
  return { max, names: Object.keys(t).filter(n => t[n] === max).join(' and ') };
};
const INTENTS = { top_scorer: /top ?scorer|most runs|highest scorer/, top_bowler: /top ?bowler|best bowler|most wickets/,
  run_rate: /run ?rate/, sixes: /six(es)?\b/, fours: /four(s)?\b|boundar(y|ies) of four/, player: /\b[md] (arjun|kabir|vivaan|ishan|rohan|dev|aman|neel|yash|sameer|tarun)\b/,
  score: /\bscore\b|how many (runs|wickets)|wickets (down|fell)/ };
const NO = 'I can’t answer that from this match’s data. Try the score (also by team, innings or after N overs), top scorer, top bowler, run rate, fours, sixes or a player such as “M Arjun”.';
// With or without an LLM, any word outside this list means the question may ask for something we would silently ignore.
const KNOWN = new Set(('what whats is was are the a an of in on for by so far this current match game innings first second 1st 2nd team who whos how many much has have had did do does score scored scorer top most highest best bowler runs run rate wickets wicket down fell taken took hit six sixes four fours after overs over at mumbai mariners delhi dynamos m d arjun kabir vivaan ishan rohan dev aman neel yash sameer tarun now their his tell me').split(' '));

export async function answer(question, balls, llm) {
  const text = question.toLowerCase().replace(/[’']/g, '');
  if (!balls.length || /yesterday|last (match|game|over|ball)|previous|\bwill\b|predict|partnership|powerplay|death|economy|strike rate|catch|not out|average|between|last \d|least|lowest|second (top|best|highest)|in (the )?\d+(st|nd|rd|th) over|over \d/.test(text)) return NO;
  const teams = [[/mumbai|mariners/, 'Mumbai Mariners'], [/delhi|dynamos/, 'Delhi Dynamos']].filter(([r]) => r.test(text)).map(t => t[1]);
  if (teams.length > 1 || text.split(new RegExp(INTENTS.player.source)).length > 3 || /required/.test(text)) return NO;
  let intent = Object.keys(INTENTS).find(k => INTENTS[k].test(text));
  const picked = await llm(`Classify a cricket question as one of: ${Object.keys(INTENTS)}, none. player means one named player's runs or wickets. Use none if the labels do not fully answer it. Reply with the label only.`, question);
  if (picked) { const l = picked.toLowerCase().replace(/[^a-z_]/g, ''); intent = Object.hasOwn(INTENTS, l) ? l : null; }
  if ((text.match(/[a-z0-9]+/g) || []).some(w => !KNOWN.has(w) && !/^\d+$/.test(w))) return NO;
  if (!intent) return NO;
  const after = text.match(/after (\d+) overs?/)?.[1];
  if (after && intent !== 'score') return NO;
  const innings = /\b(first|1st) innings/.test(text) ? 1 : /\b(second|2nd) innings/.test(text) ? 2 : null;
  const team = teams[0], bowling = intent === 'top_bowler';
  let set = balls.filter(b => (!innings || b.innings === innings) && (!team || (bowling ? b.team !== team : b.team === team)));
  if (!set.length) return `There is no data for that yet in this match.`;
  const where = `${team ? ` for ${team}` : ''}${innings ? ` in innings ${innings}` : ' in this match'}`;
  if (intent === 'score' || intent === 'run_rate') {
    let b = set.at(-1);
    if (after) {
      const upto = set.filter(x => x.innings === b.innings && x.over <= +after);
      b = upto.at(-1);
      if (!b || upto.filter(x => x.legal).length < after * 6) return `That innings has no score after ${after} overs.`;
    }
    return intent === 'run_rate' ? `${b.team}’s run rate is ${b.score.runRate}.` : `${b.team} were ${b.score.runs}/${b.score.wickets} after ${b.score.overs} overs.`;
  }
  if (intent === 'sixes' || intent === 'fours') {
    const hit = set.filter(b => b.bat === (intent === 'sixes' ? 6 : 4));
    const who = text.match(INTENTS.player)?.[0];
    if (who) return `${who.replace(/\b\w/g, c => c.toUpperCase())}: ${hit.filter(b => b.batter.toLowerCase() === who).length} ${intent}${where}.`;
    if (/\bwho\b/.test(text)) { const t = tally(hit, 'batter', () => 1); return t.max ? `Most ${intent}${where}: ${t.names}, ${t.max}.` : `No ${intent} yet${where}.`; }
    return `${hit.length} ${intent}${where}.`;
  }
  if (intent === 'top_scorer') { const t = tally(set, 'batter', b => b.bat); return `Top scorer${where}: ${t.names}, ${t.max} runs.`; }
  if (bowling) { const t = tally(set, 'bowler', b => +b.wicket); return t.max ? `Most wickets${where}: ${t.names}, ${t.max}.` : `No wickets yet${where}.`; }
  const name = text.match(INTENTS.player)?.[0];
  if (!name) return NO;
  const is = key => balls.filter(b => b[key].toLowerCase() === name && (!innings || b.innings === innings));
  if (/wicket/.test(text)) return `${name.toUpperCase()[0]}${name.slice(1, 2)}${name[2].toUpperCase()}${name.slice(3)} has ${is('bowler').filter(b => b.wicket).length} wickets${where}.`;
  const bat = is('batter');
  return bat.length ? `${bat[0].batter} has scored ${bat.reduce((n, b) => n + b.bat, 0)} runs${where}.` : 'That player has not batted yet.';
}
