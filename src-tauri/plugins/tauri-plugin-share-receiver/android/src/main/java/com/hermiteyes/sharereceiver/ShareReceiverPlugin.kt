package com.hermiteyes.sharereceiver

import android.app.Activity
import android.content.Intent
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
        private val URL_REGEX = Regex("""https?://[^\s<>"'`]+""")
        private val TRAILING_PUNCT = charArrayOf('.', ',', ')', ']', '}', ';', ':', '!', '?', '\'', '"')
    }

    override fun load(webView: WebView) {
        super.load(webView)
        val initialIntent = activity.intent
        val payload = extractSharePayload(initialIntent, "cold_start")
        if (payload != null) {
            synchronized(queueLock) {
                pendingQueue.addLast(payload)
            }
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
                synchronized(queueLock) {
                    pendingQueue.addLast(payload)
                }
                Log.i(TAG, "Queued warm_start share intent (listener not ready)")
            }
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
        val rawText = intent.getStringExtra(Intent.EXTRA_TEXT)
            ?: intent.getStringExtra(Intent.EXTRA_SUBJECT)
            ?: return null
        val trimmed = rawText.trim()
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

    private fun clearConsumedShareIntent(intent: Intent?) {
        if (intent == null) return
        intent.action = Intent.ACTION_MAIN
        intent.removeExtra(Intent.EXTRA_TEXT)
        intent.removeExtra(Intent.EXTRA_SUBJECT)
        intent.replaceExtras(null)
    }

    private fun extractFirstUrl(raw: String): String? {
        val match = URL_REGEX.find(raw) ?: return null
        var candidate = match.value
        while (candidate.isNotEmpty() && TRAILING_PUNCT.contains(candidate.last())) {
            candidate = candidate.dropLast(1)
        }
        return candidate.ifEmpty { null }
    }
}
