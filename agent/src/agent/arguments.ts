import type { ValidateFunction } from 'ajv/dist/2020.js';
import { isObject } from '../json.ts';
import type { Action, Call } from '../rules/rule.ts';
import { compileSchema, describeErrors } from '../rules/validation.ts';
import { tools, type ToolName } from './tools.ts';

export interface RuleArguments {
  description: string;
  caller: 'exact' | 'unknown' | 'any';
  names?: string[];
  riding?: boolean;
  action: Action;
  delaySeconds?: number;
  replacesRuleId?: string;
}

export interface ToolArguments {
  list_rules: Record<string, never>;
  propose_rule: RuleArguments;
  propose_removal: { ruleId: string };
  simulate_call: { calls: Call[] };
  find_conflicts: Record<string, never>;
  ask_user: { question: string };
}

export class ToolError extends Error {
  readonly problems: string[];

  constructor(...problems: string[]) {
    super(problems.join('; '));
    this.problems = problems;
  }
}

/** Fields that only the server sets. Ignored when a model sends them. */
const SERVER_FIELDS = ['id', 'version', 'enabled', 'declineConfirmed'];

const validators = Object.fromEntries(
  tools.map(({ name, parameters }) => [name, compileSchema<unknown>(parameters)]),
) as { [Name in ToolName]: ValidateFunction<ToolArguments[Name]> };

export function parseArguments<Name extends ToolName>(name: Name, json: string): ToolArguments[Name] {
  let value: unknown;
  try {
    value = json.trim() === '' ? {} : JSON.parse(json);
  } catch {
    throw new ToolError('the arguments are not valid JSON');
  }
  const candidate = tidy(name, value);
  const validate: ValidateFunction<ToolArguments[Name]> = validators[name];
  if (!validate(candidate)) throw new ToolError(...describeErrors(validate.errors));
  return candidate;
}

/** Repairs mistakes that weak models make often and that have only one possible meaning. */
function tidy(name: ToolName, value: unknown): unknown {
  if (typeof value === 'string') {
    // The arguments were encoded as JSON twice.
    try {
      value = JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (!isObject(value)) return value;
  const fields: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (field !== null && !(name === 'propose_rule' && SERVER_FIELDS.includes(key))) fields[key] = field;
  }
  if (name === 'propose_rule') {
    if (typeof fields['names'] === 'string') fields['names'] = [fields['names']];
    if (Array.isArray(fields['names']) && fields['names'].length === 0) delete fields['names'];
    fields['riding'] = toBoolean(fields['riding']);
    if (typeof fields['delaySeconds'] === 'string' && /^\d{1,2}$/.test(fields['delaySeconds'])) {
      fields['delaySeconds'] = Number(fields['delaySeconds']);
    }
    if (fields['replacesRuleId'] === '') delete fields['replacesRuleId'];
    if (fields['riding'] === undefined) delete fields['riding'];
  }
  if (name === 'simulate_call') {
    const calls = fields['calls'] ?? ('callerName' in fields ? [fields] : undefined);
    return {
      calls: Array.isArray(calls)
        ? calls.map((call: unknown) => (isObject(call) ? { ...call, riding: toBoolean(call['riding']) } : call))
        : calls,
    };
  }
  return fields;
}

function toBoolean(value: unknown): unknown {
  return value === 'true' ? true : value === 'false' ? false : value;
}
