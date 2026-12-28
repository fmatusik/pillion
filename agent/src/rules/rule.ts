export type Action = 'answer' | 'decline' | 'show';

export type CallerCondition = { match: 'exact'; names: string[] } | { match: 'any' | 'unknown' };

/** One rule, as in contracts/rule.schema.json. */
export interface Rule {
  id: string;
  version: 1;
  enabled: boolean;
  description: string;
  when: { riding?: boolean; caller: CallerCondition };
  action: Action;
  delaySeconds: number;
  declineConfirmed?: boolean;
}

export interface Call {
  callerName: string;
  riding: boolean;
}

export interface Decision {
  action: Action;
  delaySeconds: number;
  ruleId: string | null;
}
