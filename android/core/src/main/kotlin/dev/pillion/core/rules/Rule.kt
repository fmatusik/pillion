package dev.pillion.core.rules

enum class RuleAction { ANSWER, DECLINE, SHOW }

sealed interface CallerMatch {
    data class Exact(val names: List<String>) : CallerMatch
    data object Unknown : CallerMatch
    data object Any : CallerMatch
}

/** One rule, as defined by contracts/rule.schema.json. */
data class Rule(
    val id: String,
    val enabled: Boolean,
    val description: String,
    val caller: CallerMatch,
    /** Null matches in both states. */
    val riding: Boolean?,
    val action: RuleAction,
    val delaySeconds: Int,
    /** The owner confirmed separately that this rule may decline calls by itself. */
    val declineConfirmed: Boolean,
)

data class Decision(val action: RuleAction, val delaySeconds: Int, val ruleId: String?) {
    companion object {
        val SHOW = Decision(RuleAction.SHOW, 0, null)
    }
}
