package dev.pillion.core.rules

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

class InvalidRulesException(message: String) : Exception(message)

/** The agent's answer to `GET /api/rules`. */
data class RuleSet(val revision: Long, val rules: List<Rule>) {
    companion object {
        val EMPTY = RuleSet(0, emptyList())
        const val MAX_RULES = 200

        /**
         * Accepts a rule set only if every rule follows contracts/rule.schema.json. One bad rule rejects them all:
         * running half of what the owner approved could be worse than keeping the old rules.
         */
        fun parse(json: String): RuleSet {
            val root = try {
                Json.parseToJsonElement(json)
            } catch (e: SerializationException) {
                throw InvalidRulesException("not JSON")
            }
            val fields = root.asObject("answer")
            val revision = fields.required("revision").asNumber("revision")
            val rules = fields.required("rules") as? JsonArray ?: fail("rules is not a list")
            if (rules.size > MAX_RULES) fail("too many rules")
            val parsed = rules.mapIndexed { index, rule -> parseRule(rule, "rule ${index + 1}") }
            if (parsed.distinctBy { it.id }.size != parsed.size) fail("duplicate rule id")
            return RuleSet(revision, parsed)
        }

        private fun parseRule(element: JsonElement, where: String): Rule {
            val rule = element.asObject(where)
            rule.allowOnly(where, RULE_FIELDS)
            if (rule.required("version").asNumber("version") != 1L) fail("$where: unsupported version")
            val conditions = rule.required("when").asObject("$where: when")
            conditions.allowOnly("$where: when", setOf("riding", "caller"))
            return Rule(
                id = rule.required("id").asText("id").also { if (!UUID.matches(it)) fail("$where: bad id") },
                enabled = rule.required("enabled").asBoolean("enabled"),
                description = rule.required("description").asText("description")
                    .also { if (it.isEmpty() || it.codePointLength() > 200) fail("$where: bad description") },
                caller = parseCaller(conditions.required("caller").asObject("$where: caller"), where),
                riding = conditions["riding"]?.asBoolean("riding"),
                action = when (val action = rule.required("action").asText("action")) {
                    "answer" -> RuleAction.ANSWER
                    "decline" -> RuleAction.DECLINE
                    "show" -> RuleAction.SHOW
                    else -> fail("$where: unknown action $action")
                },
                delaySeconds = rule.required("delaySeconds").asNumber("delaySeconds")
                    .also { if (it !in 0..15) fail("$where: bad delay") }.toInt(),
                declineConfirmed = rule["declineConfirmed"]?.asBoolean("declineConfirmed") ?: false,
            )
        }

        private fun parseCaller(caller: JsonObject, where: String): CallerMatch {
            val match = caller.required("match").asText("match")
            caller.allowOnly("$where: caller", if (match == "exact") setOf("match", "names") else setOf("match"))
            return when (match) {
                "any" -> CallerMatch.Any
                "unknown" -> CallerMatch.Unknown
                "exact" -> {
                    val names = (caller.required("names") as? JsonArray ?: fail("$where: names is not a list"))
                        .map { it.asText("name") }
                    if (names.size !in 1..20) fail("$where: bad number of names")
                    if (names.any { it.isBlank() || it.codePointLength() > 100 }) fail("$where: bad name")
                    CallerMatch.Exact(names)
                }
                else -> fail("$where: unknown match $match")
            }
        }

        private val RULE_FIELDS = setOf(
            "id", "version", "enabled", "description", "when", "action", "delaySeconds", "declineConfirmed",
        )
        private val UUID = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

        private fun fail(reason: String): Nothing = throw InvalidRulesException(reason)

        private fun JsonObject.required(name: String) = get(name) ?: fail("$name is missing")

        private fun JsonObject.allowOnly(where: String, names: Set<String>) {
            (keys - names).firstOrNull()?.let { fail("$where: unexpected field $it") }
        }

        private fun JsonElement.asObject(name: String) = this as? JsonObject ?: fail("$name is not an object")

        private fun JsonElement.asText(name: String): String =
            (this as? JsonPrimitive)?.takeIf { it.isString }?.content ?: fail("$name is not text")

        private fun JsonElement.asBoolean(name: String): Boolean =
            (this as? JsonPrimitive)?.takeUnless { it.isString }?.content?.toBooleanStrictOrNull()
                ?: fail("$name is not true or false")

        private fun JsonElement.asNumber(name: String): Long =
            (this as? JsonPrimitive)?.takeUnless { it.isString }?.content?.toLongOrNull()
                ?: fail("$name is not a whole number")

        private fun String.codePointLength() = codePointCount(0, length)
    }
}
