# Contracts

Shared by the Android app and the agent. Both must return the same result for every case.

- `rule.schema.json`: the shape of one rule. Everything the model produces is validated against it.
- `api.md`: how the phone pairs with the agent and downloads rules.
- `rule-cases.json`: a list of rules, a call, and the expected decision.

## How a decision is made

1. Ignore disabled rules and rules whose conditions do not match.
2. A `decline` rule without `declineConfirmed: true` acts as `show`.
3. The most specific rule wins: `exact`, then `unknown`, then `any`. Between equals, a rule with a `riding`
   condition beats one without it.
4. If the winners disagree on the action, the result is `show` with no `ruleId`. If they agree, the longest delay
   wins, then the first rule in the list. If they all agree on `show`, the first one wins.
5. No match means `show` with no `ruleId`. `show` always has a delay of 0.

## How names are compared

Before comparing, each name is cleaned, in this order:

1. Unicode NFC.
2. Invisible format characters (category `Cf`) are removed.
3. Every run of whitespace, including no-break and other Unicode spaces, becomes one space. The ends are trimmed.
4. Case is folded one character at a time: to upper case, then to lower case, without a locale. A mapping that would
   give more than one character is skipped, so `ß` stays different from `ss`.

An `exact` name that is empty after cleaning never matches, and the agent refuses to create one.

A caller is `unknown` when the cleaned name is empty, or has at least one digit and otherwise only spaces and
`+ - ( ) . / * #`. How iOS labels a withheld number still has to be checked on a real phone.
