package dev.pillion.app.agent

import android.content.Context
import androidx.core.content.edit
import dev.pillion.core.rules.InvalidRulesException
import dev.pillion.core.rules.RuleSet

/** What survives a restart. Private to this app and excluded from backups. */
class Settings(context: Context) {
    private val store = context.getSharedPreferences("pillion", Context.MODE_PRIVATE)

    var riding: Boolean
        get() = store.getBoolean("riding", false)
        set(value) = store.edit { putBoolean("riding", value) }

    val server: String? get() = store.getString("server", null)
    val token: String? get() = store.getString("token", null)

    fun pair(server: String, token: String) = store.edit {
        putString("server", server)
        putString("token", token)
    }

    /** Keeps the rules: they work without the agent. */
    fun forgetToken() = store.edit { remove("token") }

    fun unpair() = store.edit {
        remove("server")
        remove("token")
        remove("rules")
    }

    fun loadRules(): RuleSet {
        val json = store.getString("rules", null) ?: return RuleSet.EMPTY
        return try {
            RuleSet.parse(json)
        } catch (e: InvalidRulesException) {
            // Without rules every call is only shown, which is always safe.
            RuleSet.EMPTY
        }
    }

    fun saveRules(json: String) = store.edit { putString("rules", json) }
}
