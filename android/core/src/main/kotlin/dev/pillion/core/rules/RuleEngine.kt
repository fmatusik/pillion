package dev.pillion.core.rules

import java.text.Normalizer

/**
 * Decides what to do with a call. The rules are written down in contracts/README.md, and the agent has to
 * reach the same decisions: both run contracts/rule-cases.json.
 */
object RuleEngine {
    /** [callerName] is what the iPhone shows; empty if it shows no name. */
    fun decide(rules: List<Rule>, callerName: String, riding: Boolean): Decision {
        val name = normalize(callerName)
        val matching = rules.filter { it.enabled && it.matches(name, riding) }
        val best = matching.maxOfOrNull(::specificity) ?: return Decision.SHOW
        val winners = matching.filter { specificity(it) == best }

        val action = winners.first().effectiveAction
        if (winners.any { it.effectiveAction != action }) return Decision.SHOW
        // maxByOrNull keeps the first of equals, as the contract asks.
        val winner = if (action == RuleAction.SHOW) winners.first() else winners.maxBy { it.delaySeconds }
        return Decision(action, if (action == RuleAction.SHOW) 0 else winner.delaySeconds, winner.id)
    }

    fun isUnknown(callerName: String): Boolean = isUnknownNormalized(normalize(callerName))

    /** An unconfirmed decline must never decline. */
    private val Rule.effectiveAction: RuleAction
        get() = if (action == RuleAction.DECLINE && !declineConfirmed) RuleAction.SHOW else action

    private fun Rule.matches(name: String, isRiding: Boolean): Boolean {
        if (riding != null && riding != isRiding) return false
        return when (caller) {
            CallerMatch.Any -> true
            CallerMatch.Unknown -> isUnknownNormalized(name)
            is CallerMatch.Exact -> name.isNotEmpty() && caller.names.any { normalize(it) == name }
        }
    }

    private fun specificity(rule: Rule): Int {
        val caller = when (rule.caller) {
            is CallerMatch.Exact -> 2
            CallerMatch.Unknown -> 1
            CallerMatch.Any -> 0
        }
        return caller * 2 + if (rule.riding != null) 1 else 0
    }

    private fun isUnknownNormalized(name: String) = name.isEmpty() || PHONE_NUMBER.matches(name)

    private fun normalize(name: String): String =
        Normalizer.normalize(name, Normalizer.Form.NFC)
            .replace(INVISIBLE, "")
            .replace(WHITESPACE, " ")
            .trim()
            .map(::foldCase)
            .joinToString("")

    /** One character at a time, so "ß" does not become "ss". The agent does the same. */
    private fun foldCase(character: Char): Char {
        val upper = character.uppercase().singleOrNull() ?: character
        return upper.lowercase().singleOrNull() ?: upper
    }

    private val INVISIBLE = Regex("\\p{Cf}")
    private val WHITESPACE = Regex("[\\s\\p{Z}]+")
    private val PHONE_NUMBER = Regex("(?=.*[0-9])[0-9 +\\-().*/#]+")
}
