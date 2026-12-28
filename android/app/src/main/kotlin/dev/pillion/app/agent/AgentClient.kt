package dev.pillion.app.agent

import dev.pillion.app.BuildConfig
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import org.json.JSONException
import org.json.JSONObject

/** The phone's side of contracts/api.md. Blocking: call it from a background thread. */
class AgentClient {
    sealed interface Result {
        data class Ok(val body: String) : Result
        data class Refused(val status: Int) : Result
        data object Offline : Result
        data object Unexpected : Result
    }

    fun pair(server: String, code: String): Result {
        val result = request("$server/api/pair", token = null, body = JSONObject().put("code", code).toString())
        if (result !is Result.Ok) return result
        val token = try {
            JSONObject(result.body).getString("token")
        } catch (e: JSONException) {
            return Result.Unexpected
        }
        return if (TOKEN.matches(token)) Result.Ok(token) else Result.Unexpected
    }

    fun rules(server: String, token: String): Result = request("$server/api/rules", token, body = null)

    private fun request(url: String, token: String?, body: String?): Result {
        val connection = try {
            URI(url).toURL().openConnection() as HttpURLConnection
        } catch (e: IOException) {
            return Result.Offline
        }
        return try {
            connection.connectTimeout = TIMEOUT_MS
            // The agent may be asleep and needs a moment to wake up.
            connection.readTimeout = TIMEOUT_MS
            // A redirect could carry the token to another server.
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = connection.responseCode
            if (status != HttpURLConnection.HTTP_OK) return Result.Refused(status)
            connection.inputStream.use(::readLimited)?.let { Result.Ok(it) } ?: Result.Unexpected
        } catch (e: IOException) {
            Result.Offline
        } finally {
            connection.disconnect()
        }
    }

    /** Null if the answer is longer than any real rule set. */
    private fun readLimited(input: InputStream): String? {
        val bytes = ByteArrayOutputStream()
        val buffer = ByteArray(8 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) return bytes.toString("UTF-8")
            bytes.write(buffer, 0, count)
            if (bytes.size() > MAX_ANSWER_BYTES) return null
        }
    }

    companion object {
        private const val TIMEOUT_MS = 20_000
        private const val MAX_ANSWER_BYTES = 512 * 1024
        private val TOKEN = Regex("[A-Za-z0-9_-]{43}")

        /** Turns what was typed into an origin such as `https://example.com`, or null if it is not one. */
        fun parseServer(typed: String): String? {
            val text = typed.trim().trimEnd('/')
            val uri = try {
                URI(if ("://" in text) text else "https://$text")
            } catch (e: URISyntaxException) {
                return null
            }
            val secure = uri.scheme == "https" || (BuildConfig.DEBUG && uri.scheme == "http" && uri.host == "10.0.2.2")
            val isOrigin = uri.rawPath.isNullOrEmpty() && uri.rawQuery == null && uri.rawFragment == null &&
                uri.rawUserInfo == null
            return uri.toString().takeIf { secure && isOrigin && !uri.host.isNullOrEmpty() }
        }
    }
}
