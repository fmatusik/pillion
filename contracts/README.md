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
   wins, then the first rule in the list.
5. No match means `show` with no `ruleId`. `show` always has a delay of 0.

## How names are compared

Before comparing, both names are converted to Unicode NFC, invisible format characters (category `Cf`) are removed,
runs of whitespace become one space, the ends are trimmed, and case is ignored.

A caller is `unknown` when the cleaned name is empty, or has at least one digit and otherwise only spaces and
`+ - ( ) . / * #`. How iOS labels a withheld number still has to be checked on a real phone.
