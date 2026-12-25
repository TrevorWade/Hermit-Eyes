package com.hermiteyes.sharereceiver

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.UUID

@TauriPlugin
class ShareReceiverPlugin(private val activity: Activity) : Plugin(activity) {

    private val queueLock = Any()
    private val pendingQueue = ArrayDeque<JSObject>()

    companion object {
        private const val TAG = "HermitShareReceiver"
        private const val EVENT_RECEIVED = "share-receiver://received"
        private const val MAX_EXTRA_TEXT_LEN = 16_384
        private const val MAX_PENDING_QUEUE = 32
        private val URL_REGEX = Regex("""https?://[^\s<>"'`]+""", RegexOption.IGNORE_CASE)
        private val TRAILING_PUNCT = charArrayOf('.', ',', ')', ']', '}', ';', ':', '!', '?', '\'', '"')
    }

    override fun load(webView: WebView) {
        super.load(webView)
        val initialIntent = activity.intent
        val payload = extractSharePayload(initialIntent, "cold_start")
        if (payload != null) {
            enqueuePending(payload)
            clearConsumedShareIntent(initialIntent)
            Log.i(TAG, "Captured cold_start share intent; queued for drain")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val payload = extractSharePayload(intent, "warm_start")
        if (payload != null) {
            clearConsumedShareIntent(intent)
            if (hasListener(EVENT_RECEIVED)) {
                trigger(EVENT_RECEIVED, payload)
                Log.i(TAG, "Delivered warm_start share intent via event channel")
            } else {
                enqueuePending(payload)
                Log.i(TAG, "Queued warm_start share intent (listener not ready)")
            }
        }
    }

    private fun enqueuePending(payload: JSObject) {
        synchronized(queueLock) {
            while (pendingQueue.size >= MAX_PENDING_QUEUE) {
                pendingQueue.removeFirst()
            }
            pendingQueue.addLast(payload)
        }
    }

    @Command
    fun getPendingShares(invoke: Invoke) {
        val items = JSArray()
        var drainedCount = 0
        synchronized(queueLock) {
            while (pendingQueue.isNotEmpty()) {
                items.put(pendingQueue.removeFirst())
                drainedCount += 1
            }
        }
        Log.i(TAG, "getPendingShares drained $drainedCount item(s)")
        val result = JSObject()
        result.put("items", items)
        invoke.resolve(result)
    }

    private fun extractSharePayload(intent: Intent?, source: String): JSObject? {
        if (intent == null || intent.action != Intent.ACTION_SEND) {
            return null
        }
        val mime = intent.type ?: "text/plain"
        if (!mime.startsWith("text/")) {
            return null
        }
        val rawText = try {
            intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
                ?: intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()
        } catch (_: Throwable) {
            return null
        } ?: return null

        val trimmed = truncateSafely(rawText.trim(), MAX_EXTRA_TEXT_LEN)
        if (trimmed.isEmpty()) {
            return null
        }
        val extracted = extractFirstUrl(trimmed)
        return JSObject().apply {
            put("id", UUID.randomUUID().toString())
            put("raw_text", trimmed)
            put("extracted_url", extracted)
            put("mime_type", mime)
            put("source", source)
            put("received_at_ms", System.currentTimeMillis())
        }
    }

    private fun truncateSafely(text: String, maxLen: Int): String {
        if (text.length <= maxLen) return text
        var end = maxLen
        if (end > 0 && Character.isHighSurrogate(text[end - 1])) {
            end -= 1
        }
        return text.substring(0, end)
    }

    private fun clearConsumedShareIntent(intent: Intent?) {
        if (intent == null) return
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(Intent.EXTRA_TEXT)
        intent.removeExtra(Intent.EXTRA_SUBJECT)
        intent.replaceExtras(null)
    }

    private fun extractFirstUrl(raw: String): String? {
        for (match in URL_REGEX.findAll(raw)) {
            var candidate = match.value
            while (candidate.isNotEmpty() && TRAILING_PUNCT.contains(candidate.last())) {
                candidate = candidate.dropLast(1)
            }
            if (candidate.isEmpty()) continue
            val uri = try {
                Uri.parse(candidate)
            } catch (_: Throwable) {
                null
            } ?: continue
            val scheme = uri.scheme?.lowercase()
            if ((scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()) {
                return candidate
            }
        }
        return null
    }
}
