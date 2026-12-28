import { existsSync, readFileSync } from 'node:fs';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import { normalizeName } from './engine.ts';
import type { Rule } from './rule.ts';

/** The build copies the schema next to the code; when running from the sources it is read from contracts/. */
const schemaUrl = ['../rule.schema.json', '../../../contracts/rule.schema.json']
  .map((path) => new URL(path, import.meta.url))
  .find((url) => existsSync(url));
if (schemaUrl === undefined) throw new Error('rule.schema.json not found');

const ruleSchema = JSON.parse(readFileSync(schemaUrl, 'utf8')) as { $id: string };

export const RULE_SCHEMA_ID = ruleSchema.$id;

const ajv = new Ajv2020({ allErrors: true });
const isRule = ajv.compile<Rule>(ruleSchema);

/** Compiles a schema that may refer to the rule schema by its id. */
export function compileSchema<T>(schema: object): ValidateFunction<T> {
  return ajv.compile<T>(schema);
}

/** Returns the problems, or an empty list when the value is a valid rule. */
export function ruleErrors(value: unknown): string[] {
  if (!isRule(value)) return describeErrors(isRule.errors);
  const { caller } = value.when;
  // The schema accepts a name made only of invisible characters, which would match a withheld number.
  if (caller.match === 'exact' && caller.names.some((name) => normalizeName(name) === '')) {
    return ['names: a name has no visible characters'];
  }
  return [];
}

export function describeErrors(errors: ErrorObject[] | null | undefined): string[] {
  const lines = (errors ?? []).map((error) => {
    const field = error.instancePath.slice(1).replaceAll('/', '.') || 'value';
    const extra: unknown = error.params['additionalProperty'] ?? error.params['allowedValues'];
    return `${field}: ${error.message ?? 'invalid'}${extra === undefined ? '' : ` (${JSON.stringify(extra)})`}`;
  });
  return [...new Set(lines)].slice(0, 6);
}
