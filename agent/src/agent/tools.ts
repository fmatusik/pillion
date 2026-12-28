import type { ToolDefinition } from '../model/model.ts';

const riding = {
  type: 'boolean',
  description: 'true: only while riding. false: only while not riding. Leave out: always.',
};

const callSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['callerName', 'riding'],
  properties: {
    callerName: { type: 'string', maxLength: 100, description: 'Name on the screen. Empty for an unknown caller.' },
    riding: { type: 'boolean' },
  },
};

const noParameters = { type: 'object', additionalProperties: false, properties: {} };

export const tools = [
  {
    name: 'list_rules',
    description: 'Lists the approved rules and the drafts of this conversation.',
    parameters: noParameters,
  },
  {
    name: 'propose_rule',
    description:
      'Adds one draft rule, or replaces a rule or a draft. The result says how test calls would be handled. ' +
      'The owner has to approve every draft on the page.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['description', 'caller', 'action'],
      properties: {
        description: { type: 'string', minLength: 1, maxLength: 200, description: "Short, in the owner's language." },
        caller: {
          enum: ['exact', 'unknown', 'any'],
          description: 'exact: the contacts in names. unknown: no name, or only a phone number. any: every caller.',
        },
        names: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: { type: 'string', maxLength: 100, pattern: '\\S' },
          description: 'Only with caller=exact. Names exactly as saved in the iPhone contacts.',
        },
        riding,
        action: { enum: ['answer', 'decline', 'show'], description: 'show: do nothing, only show the call.' },
        delaySeconds: {
          type: 'integer',
          minimum: 0,
          maximum: 15,
          description: 'Seconds before the action. Default 3, always 0 for show.',
        },
        replacesRuleId: { type: 'string', description: 'Id of the rule (R1) or draft (D1) that this one replaces.' },
      },
    },
  },
  {
    name: 'propose_removal',
    description: 'Proposes to delete an approved rule (R1), or drops a draft (D1).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['ruleId'],
      properties: { ruleId: { type: 'string' } },
    },
  },
  {
    name: 'simulate_call',
    description: 'Shows what the phone would do with one or more calls, using approved rules and drafts together.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['calls'],
      properties: { calls: { type: 'array', minItems: 1, maxItems: 10, items: callSchema } },
    },
  },
  {
    name: 'find_conflicts',
    description: 'Lists pairs of rules that match the same call but do different things, and says which one wins.',
    parameters: noParameters,
  },
  {
    name: 'ask_user',
    description: 'Asks the owner one short question and waits for the answer.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['question'],
      properties: { question: { type: 'string', minLength: 1, maxLength: 500, pattern: '\\S' } },
    },
  },
] as const satisfies readonly ToolDefinition[];

export type ToolName = (typeof tools)[number]['name'];

export const isToolName = (name: string): name is ToolName => tools.some((tool) => tool.name === name);
