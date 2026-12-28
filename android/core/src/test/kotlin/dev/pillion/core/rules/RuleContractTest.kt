package dev.pillion.core.rules

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class RuleContractTest {
    private val cases = Json.parseToJsonElement(File(System.getProperty("contracts"), "rule-cases.json").readText())
        .jsonObject.getValue("cases").jsonArray.map { it.jsonObject }

    @Test
    fun `decides every shared case like the agent`() {
        assertTrue(cases.size >= 34)
        for (case in cases) {
            val call = case.getValue("call").jsonObject
            val expected = case.getValue("expected").jsonObject
            assertEquals(
                Decision(
                    RuleAction.valueOf(expected.getValue("action").jsonPrimitive.content.uppercase()),
                    expected.getValue("delaySeconds").jsonPrimitive.int,
                    expected.getValue("ruleId").jsonPrimitive.contentOrNull,
                ),
                RuleEngine.decide(
                    RuleSet.parse("""{"revision":1,"rules":${case.getValue("rules")}}""").rules,
                    call.getValue("callerName").jsonPrimitive.content,
                    call.getValue("riding").jsonPrimitive.boolean,
                ),
                case.getValue("name").jsonPrimitive.content,
            )
        }
    }

    @Test
    fun `a name of invisible characters matches nobody, not even a withheld number`() {
        val rules = parse(valid.replace("\"any\"", "\"exact\",\"names\":[\"\\u200b\\u2060\"]")).rules
        assertEquals(Decision.SHOW, RuleEngine.decide(rules, "", riding = true))
    }

    private val valid = """{"id":"00000000-0000-4000-8000-000000000001","version":1,"enabled":true,
        "description":"x","when":{"caller":{"match":"any"}},"action":"answer","delaySeconds":3}"""

    private fun parse(rule: String) = RuleSet.parse("""{"revision":1,"rules":[$rule]}""")

    @Test
    fun `rejects everything the schema rejects`() {
        parse(valid)
        val broken = listOf(
            valid.replace("\"version\":1", "\"version\":2"),
            valid.replace("\"version\":1", "\"version\":\"1\""),
            valid.replace("\"answer\"", "\"explode\""),
            valid.replace("\"delaySeconds\":3", "\"delaySeconds\":16"),
            valid.replace("\"delaySeconds\":3", "\"delaySeconds\":-1"),
            valid.replace("\"delaySeconds\":3", "\"delaySeconds\":1.5"),
            valid.replace("\"enabled\":true", "\"enabled\":\"true\""),
            valid.replace("\"x\"", "\"\""),
            valid.replace("\"x\"", "null"),
            valid.replace("0000-4000", "zzzz-4000"),
            valid.replace("\"any\"", "\"some\""),
            valid.replace("\"any\"", "\"exact\""),
            valid.replace("\"any\"", "\"exact\",\"names\":[]"),
            valid.replace("\"any\"", "\"exact\",\"names\":[\" \"]"),
            valid.replace("\"any\"", "\"any\",\"names\":[\"Ania\"]"),
            valid.replace("\"when\":{", "\"when\":{\"riding\":\"yes\","),
            valid.replace("\"when\":{", "\"when\":{\"weather\":true,"),
            valid.replace("\"action\"", "\"surprise\":1,\"action\""),
            "$valid,$valid",
            "[]",
            "null",
        )
        for (rule in broken) assertFailsWith<InvalidRulesException>(rule) { parse(rule) }
        for (answer in listOf("", "[]", "{}", "<html>", """{"revision":1}""", """{"revision":1,"rules":{}}""")) {
            assertFailsWith<InvalidRulesException>(answer) { RuleSet.parse(answer) }
        }
    }

    @Test
    fun `every field is required`() {
        val fields = Json.parseToJsonElement(valid).jsonObject
        for (name in fields.keys) {
            assertFailsWith<InvalidRulesException>(name) { parse(JsonObject(fields - name).toString()) }
        }
        val named = JsonObject(fields + ("description" to JsonPrimitive("ż".repeat(201))))
        assertFailsWith<InvalidRulesException> { parse(named.toString()) }
    }
}
