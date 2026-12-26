export interface ParsedFlags {
  positional: string[];
  flags: Record<string, string | boolean>;
}

type FlagKind = 'value' | 'switch';
/** Command name -> its flags. */
type Grammar = Map<string, Map<string, FlagKind>>;

const COMMON_FLAGS: [string, FlagKind][] = [['port', 'value'], ['json', 'switch'], ['help', 'switch']];
const INTEGER_FLAGS: Record<string, { min?: number; max?: number }> = {
  port: { min: 1, max: 65535 },
  tab: { min: 0 },
  ref: { min: 0 },
  epoch: { min: 0 },
  'max-nodes': { min: 1 },
  'max-age-s': {},
};

/** The help text is the grammar: `--name <x>` takes a value, `--name` alone is a switch. */
export function readGrammar(helpText: string): Grammar {
  const grammar: Grammar = new Map([['', new Map(COMMON_FLAGS)]]);
  for (const line of helpText.split('\n')) {
    const command = line.match(/^ {2}([a-z]+(?: [a-z]+)?)/)?.[1];
    if (!command) continue;
    const flags = Array.from(line.matchAll(/--([a-z-]+)( [^-[|(])?/g), (m): [string, FlagKind] => [m[1], m[2] ? 'value' : 'switch']);
    grammar.set(command, new Map([...flags, ...COMMON_FLAGS]));
  }
  return grammar;
}

export function parseCliArgs(argv: string[], grammar: Grammar): ParsedFlags {
  const takesValue = new Set([...grammar.values()].flatMap((flags) => [...flags].filter(([, kind]) => kind === 'value').map(([name]) => name)));
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = Object.create(null);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (takesValue.has(key) && next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
}

/** What is wrong with the arguments, in words the caller can act on. Null when nothing is, or the command is unknown. */
export function findArgumentError({ positional, flags }: ParsedFlags, grammar: Grammar): string | null {
  const twoWords = positional.slice(0, 2).join(' ');
  const command = grammar.has(twoWords) ? twoWords : (positional[0] ?? '');
  const allowed = grammar.get(command);
  if (!allowed) return null;

  for (const [name, value] of Object.entries(flags)) {
    const kind = allowed.get(name);
    if (!kind) return `Unknown flag --${name}${command && ` for \`${command}\``}. It accepts ${[...allowed.keys()].map((f) => `--${f}`).join(', ')}.`;
    if (kind === 'switch') {
      if (value !== true) return `--${name} takes no value. Leave the flag out to turn it off.`;
      continue;
    }
    if (typeof value !== 'string') return `--${name} needs a value. If the value starts with --, write --${name}=<value>.`;
    const range = INTEGER_FLAGS[name];
    if (range) {
      const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = range;
      const allowedNumbers = range.max !== undefined ? ` from ${min} to ${max}` : range.min !== undefined ? `, ${min} or more` : '';
      if (!/^-?\d+$/.test(value) || Number(value) < min || Number(value) > max) return `--${name} must be a whole number${allowedNumbers}, not "${value}".`;
    }
    if (name === 'params') {
      const problem = findParamsError(value);
      if (problem) return problem;
    }
  }

  const extra = positional.slice(command ? command.split(' ').length : 0);
  if (extra.length > 0) return `Unexpected "${extra[0]}" after \`${command}\`. Pass values with a flag, and quote a value that has spaces.`;
  return null;
}

function findParamsError(raw: string): string | null {
  const example = `Example: --params '{"urls":["https://example.com"]}'.`;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? null : `--params must be a JSON object. ${example}`;
  } catch (err) {
    return `--params is not valid JSON (${err instanceof Error ? err.message : String(err)}). ${example}`;
  }
}
