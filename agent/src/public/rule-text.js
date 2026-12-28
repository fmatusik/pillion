/** Describes a rule from its data. The model's own description is not used, because it could be wrong. */
export function ruleText(rule, t) {
  const { caller, riding } = rule.when;
  const who =
    caller.match === 'exact'
      ? caller.names.map(t.quote).join(t.or)
      : caller.match === 'unknown'
        ? t.unknownRule
        : t.anyCaller;
  const condition = riding === undefined ? t.always(who) : riding ? t.whileRiding(who) : t.whileNotRiding(who);
  return t.ruleSentence(condition, t.actions[rule.action](rule.delaySeconds));
}

export function callerText({ callerName }, kind, t) {
  if (kind === 'other') return t.otherContact;
  return callerName.trim() === '' ? t.unknownCaller : callerName;
}
