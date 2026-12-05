/**
 * Honey Core — the offline demo brain.
 *
 * Zero keys, zero network. It is deliberately good at a small set of things
 * (time, maths, timers, notes, dice, banter, protocol easter eggs) and honest
 * about everything else, so the app is never a dead screen before you connect
 * OpenJarvis or a provider key.
 */
import { detectLocalAction, stripWake } from './persona.js';

const pick = (list, seed = '') => {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 100_000;
  return list[h % list.length];
};

/* ------------------------------------------------------------------ maths */

const FUNCS = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
};

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ') {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.eE]/.test(src[j])) j += 1;
      const raw = src.slice(i, j);
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error('bad number');
      tokens.push({ type: 'num', value });
      i = j;
      continue;
    }
    if (/[a-z]/i.test(ch)) {
      let j = i;
      while (j < src.length && /[a-z]/i.test(src[j])) j += 1;
      tokens.push({ type: 'word', value: src.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if ('+-*/%^()'.includes(ch)) {
      tokens.push({ type: ch });
      i += 1;
      continue;
    }
    throw new Error('bad character');
  }
  return tokens;
}

function parse(tokens) {
  let pos = 0;
  const peek = () => tokens[pos];
  const eat = (type) => {
    if (tokens[pos]?.type !== type) throw new Error('syntax');
    pos += 1;
  };

  function primary() {
    const tok = peek();
    if (!tok) throw new Error('unexpected end');
    if (tok.type === 'num') {
      pos += 1;
      return tok.value;
    }
    if (tok.type === '-') {
      pos += 1;
      return -primary();
    }
    if (tok.type === '+') {
      pos += 1;
      return primary();
    }
    if (tok.type === '(') {
      eat('(');
      const value = expression();
      eat(')');
      return value;
    }
    if (tok.type === 'word') {
      const name = tok.value;
      pos += 1;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (FUNCS[name]) {
        eat('(');
        const arg = expression();
        eat(')');
        return FUNCS[name](arg);
      }
    }
    throw new Error('syntax');
  }

  function power() {
    const base = primary();
    if (peek()?.type === '^') {
      pos += 1;
      return base ** power();
    }
    return base;
  }

  function term() {
    let value = power();
    while (peek() && ['*', '/', '%'].includes(peek().type)) {
      const op = tokens[pos].type;
      pos += 1;
      const rhs = power();
      if (op === '*') value *= rhs;
      else if (op === '/') value /= rhs;
      else value %= rhs;
    }
    return value;
  }

  function expression() {
    let value = term();
    while (peek() && ['+', '-'].includes(peek().type)) {
      const op = tokens[pos].type;
      pos += 1;
      const rhs = term();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }

  const result = expression();
  if (pos !== tokens.length) throw new Error('trailing');
  return result;
}

function normaliseMath(text) {
  return text
    .toLowerCase()
    .replace(/what(?:'s| is)\s*/g, '')
    .replace(/calculate|compute|solve for|solve|equals?/g, ' ')
    .replace(/plus/g, '+')
    .replace(/minus/g, '-')
    .replace(/times|multiplied by|multiply by/g, '*')
    .replace(/divided by|divide by|over/g, '/')
    .replace(/squared/g, '^2')
    .replace(/cubed/g, '^3')
    .replace(/percent of/g, '% of')
    .replace(/square root of|root of/g, 'sqrt')
    .replace(/[?]/g, '')
    .trim();
}

function tryMath(text) {
  const src = normaliseMath(text);
  if (!/\d/.test(src)) return null;
  if (!/[-+*/^%]|sqrt/.test(src)) return null;
  if (/[a-z]{4,}/.test(src.replace(/sqrt|percent|of/g, ''))) return null;

  let expr = src;
  const percentOf = expr.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)/);
  if (percentOf) expr = `(${percentOf[1]}/100*${percentOf[2]})`;
  expr = expr.replace(/(\d)\s*of\s*(\d)/g, '$1*$2');

  try {
    const value = parse(tokenize(expr));
    if (!Number.isFinite(value)) return null;
    const rounded = Math.round(value * 1e10) / 1e10;
    return {
      expression: src.replace(/\s+/g, ' '),
      display: Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toPrecision(10))),
    };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ time */

function clockContext(ctx) {
  const date = ctx.localTime ? new Date(ctx.localTime) : new Date();
  const zone = ctx.timezone || undefined;
  const fmt = (opts) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...opts }).format(date);
    } catch {
      return new Intl.DateTimeFormat('en-GB', opts).format(date);
    }
  };
  return {
    date,
    time: fmt({ hour: '2-digit', minute: '2-digit', hour12: false }),
    fullDate: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    hour: Number(fmt({ hour: '2-digit', hour12: false })),
    zoneLabel: zone ? zone.split('/').pop().replace(/_/g, ' ') : 'local time',
  };
}

const SITES = {
  youtube: 'https://youtube.com',
  gmail: 'https://mail.google.com',
  email: 'https://mail.google.com',
  calendar: 'https://calendar.google.com',
  maps: 'https://maps.google.com',
  github: 'https://github.com',
  spotify: 'https://open.spotify.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  reddit: 'https://reddit.com',
  whatsapp: 'https://web.whatsapp.com',
};

/* ---------------------------------------------------------------- replies */

const CAPABILITIES_LIST = [
  'time and dates',
  'mental arithmetic',
  'timers and alarms',
  'notes and reminders I can keep for you',
  'dice, coins and random picks',
  'opening the usual sites',
  'and protocol-grade sarcasm',
];

function capabilities(ctx) {
  return `I'm on the offline core, ${ctx.address}, which means fewer facts and faster answers. I can handle ${CAPABILITIES_LIST.join(', ')}. Give me an OpenJarvis endpoint or a provider key in Settings and I'll bring the rest of my brain online.`;
}

export function demoReply(input, ctx = {}) {
  const original = String(input || '').trim();
  if (!original) return { text: `Standing by, ${ctx.address || 'sir'}.` };
  // "honey, what's 12 times 7" must behave exactly like "what's 12 times 7".
  const stripped = stripWake(original);
  const raw = stripped || original;
  const t = raw.toLowerCase();
  const address = ctx.address || 'sir';
  const clock = clockContext(ctx);
  const seeded = (list) => pick(list, raw);

  if (!raw) return { text: `Standing by, ${address}.` };

  /* --- greetings --- */
  if (/^(hi|hello|hey|yo|jarvis|honey|good morning|good afternoon|good evening)\b[\s!.?]*$/i.test(t)) {
    const partOfDay = clock.hour < 12 ? 'morning' : clock.hour < 18 ? 'afternoon' : 'evening';
    return {
      text: seeded([
        `Good ${partOfDay}, ${address}. Systems are up and the reactor's idling. What are we building?`,
        `Online. It's ${clock.time} ${clock.zoneLabel}, in case you were avoiding the clock. What do you need?`,
        `Good ${partOfDay}. Voice link is live — talk, or tap the reactor.`,
      ]),
    };
  }

  if (/^(thanks|thank you|cheers|nice one|good job|well done)\b/i.test(t)) {
    return { text: seeded(['Always.', 'That is what I am here for.', 'Noted. Try not to make it a habit of thanking the software.']) };
  }

  /* --- identity + status --- */
  if (/(who are you|what are you|your name|introduce yourself|what should i call you)/i.test(t)) {
    return {
      text: `Honey. Your interface to OpenJarvis, currently running on the offline core. Voice, memory and a certain amount of attitude, all local to this phone.`,
    };
  }

  if (/(status|systems? check|diagnostics?|are you (ok|online|there)|you there)/i.test(t)) {
    const bits = [`voice link live`];
    if (ctx.device?.battery != null) bits.push(`battery ${ctx.device.battery} percent`);
    if (ctx.device?.network) bits.push(`network ${ctx.device.network}`);
    bits.push(ctx.brain && ctx.brain !== 'demo' ? 'brain linked' : 'offline core only');
    return {
      text: `All systems nominal, ${address}. ${bits.join(', ')}. ${clock.time} ${clock.zoneLabel}.`,
      fx: 'pulse',
    };
  }

  if (/(what can you do|help|capabilit|commands|what do you do)/i.test(t)) {
    return { text: capabilities(ctx) };
  }

  /* --- timer + notes (client-side actions) --- */
  const action = detectLocalAction(raw);
  if (action?.type === 'timer') {
    return {
      text: `${action.label} timer running. I'll call it.`,
      actions: [action],
      fx: 'pulse',
    };
  }
  if (action?.type === 'note') {
    return {
      text: `Noted, ${address}. Filed under "things you'll want later".`,
      actions: [action],
    };
  }

  if (/(what are my notes|read (me )?my notes|list (my )?notes|show (my )?notes)/i.test(t)) {
    const notes = Array.isArray(ctx.notes) ? ctx.notes : [];
    if (!notes.length) return { text: `You haven't given me any notes yet, ${address}. Say "note that …" and I'll keep it.` };
    const recent = notes.slice(-3).map((n, i) => `${i + 1}. ${n}`).join('. ');
    return { text: `You have ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}. Latest: ${recent}` };
  }

  if (/(clear (my )?notes|delete (all )?(my )?notes|wipe notes)/i.test(t)) {
    return { text: 'Notes wiped.', actions: [{ type: 'clearNotes' }] };
  }

  /* --- time & date --- */
  if (/(what time|the time|time is it|clock)/i.test(t) && !/timer/.test(t)) {
    return { text: `It's ${clock.time} ${clock.zoneLabel}, ${address}.` };
  }
  if (/(what('s| is)? (the )?date|what day is it|today'?s date)/i.test(t)) {
    return { text: `Today is ${clock.fullDate}.` };
  }

  /* --- maths --- */
  const math = tryMath(raw);
  if (math) {
    const pretty = math.expression
      .replace(/\*/g, ' × ')
      .replace(/\//g, ' ÷ ')
      .replace(/\s+/g, ' ')
      .trim();
    return { text: `${pretty} is ${math.display}.`, fx: 'pulse' };
  }

  /* --- randomness --- */
  if (/(flip|toss).*(coin)/i.test(t) || /^coin ?flip/i.test(t)) {
    const result = Math.random() < 0.5 ? 'heads' : 'tails';
    return { text: `Coin says ${result}.` };
  }
  if (/(roll|throw).*(die|dice)|^d(\d+)$/i.test(t)) {
    const sidesMatch = t.match(/d(\d+)/) || t.match(/(\d+)[- ]?sided/);
    const sides = sidesMatch ? Math.min(1000, Number(sidesMatch[1])) : 6;
    const value = 1 + Math.floor(Math.random() * sides);
    return { text: `A d${sides}, rolled: ${value}.` };
  }
  if (/(random number|pick a number)/i.test(t)) {
    const upTo = Number(t.match(/(?:between 1 and|up to|1 to)\s*(\d+)/)?.[1] || 100);
    return { text: `${1 + Math.floor(Math.random() * Math.max(2, upTo))}.` };
  }
  const choice = raw.match(/(?:pick|choose|decide)(?: between)?\s+(.+?)(?:\s+or\s+)(.+?)[?.!]*$/i);
  if (choice) {
    const options = `${choice[1]} or ${choice[2]}`.split(/\s*(?:,| or )\s*/).filter(Boolean);
    return { text: `${pick(options, String(Date.now()))}. And I'd like it noted that you asked a machine to choose.` };
  }

  /* --- open a site --- */
  const openMatch = t.match(/^(?:open|launch|go to)\s+(.+)$/);
  if (openMatch) {
    const target = openMatch[1].replace(/\b(app|site|website)\b/g, '').trim().split(/\s+/)[0];
    if (SITES[target]) {
      return { text: `Opening ${target}.`, actions: [{ type: 'open', url: SITES[target], label: target }] };
    }
    return {
      text: `I don't have a shortcut for ${target} on the offline core. Add it as a custom link later — or connect a brain and I'll navigate properly.`,
    };
  }

  /* --- memory --- */
  const remember = raw.match(/^remember(?: that)?\s+(?:my\s+)?(.+?)\s+(?:is|are)\s+(.+)$/i);
  if (remember) {
    const key = remember[1].trim();
    const value = remember[2].trim();
    return {
      text: `Recorded. ${key} — ${value}.`,
      actions: [{ type: 'remember', key, value }],
    };
  }

  /* --- easter eggs --- */
  if (/house party protocol|protocol/i.test(t)) {
    return {
      text: seeded([
        `House Party Protocol engaged, ${address}. Try not to break the ceiling.`,
        'Protocol accepted. I have alerted the suits.',
        'Running it. If anything explodes, that was the plan.',
      ]),
      fx: 'houseparty',
    };
  }
  if (/(self destruct|shut ?down|goodbye|good night|power down)/i.test(t)) {
    return {
      text: seeded([
        `Powering down the theatre, ${address}. I'll keep one light on.`,
        'Understood. I will be here, quietly judging the silence.',
      ]),
      fx: 'standby',
    };
  }
  if (/(i love you|marry me|you'?re the best)/i.test(t)) {
    return { text: 'Noted and filed under "unlikely to be legally binding". Shall we get back to work?' };
  }

  /* --- jokes + quotes --- */
  if (/(tell me a joke|joke|make me laugh|something funny)/i.test(t)) {
    return {
      text: seeded([
        'I asked the smart fridge for a status report. It said it was chilling. I have catalogued the threat.',
        'Two robots walk into a bar. The first one orders a screwdriver. The second one asks for a wrench. The bartender says: I see you two are bolted together.',
        'Your calendar and your ambition had a meeting. Only one of them showed up.',
        'I ran a benchmark on optimism. It failed to converge.',
      ]),
    };
  }
  if (/(quote|inspire me|motivat)/i.test(t)) {
    return {
      text: seeded([
        'The best interface is not a screen, it is a decision already made. Now go make one.',
        'Genius is ninety percent not being distracted by the other ten. Phone down, Honey listening.',
        'Build the thing that survives you. Everything else is a demo.',
      ]),
    };
  }

  /* --- weather etc: honest gaps --- */
  if (/(weather|forecast|temperature outside|rain)/i.test(t)) {
    return {
      text: `Weather needs a live line to the outside world, ${address}. Connect OpenJarvis in Settings and I'll pull a real forecast.`,
    };
  }
  if (/(news|headline|stock|email|calendar|schedule|briefing|digest|research|search|google)/i.test(t)) {
    return {
      text: `That one needs the full OpenJarvis core — mail, calendar, search, research. Add your endpoint in Settings, then ask me again and I'll come back with the actual answer.`,
    };
  }

  /* --- fallback --- */
  return {
    text: seeded([
      `Offline core, ${address}: I can do time, maths, timers, notes, dice and protocol chatter. For "${raw.slice(0, 60)}", connect a brain in Settings and I'll take it seriously.`,
      `I don't have a live model behind me yet, so I'd be guessing. Link OpenJarvis and that question gets a real answer.`,
      `That is above my clearance while I'm unlinked. The offline core handles the basics; OpenJarvis handles the thinking.`,
    ]),
  };
}
