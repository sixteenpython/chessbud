package com.sixteenpython.chessbud

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

@CapacitorPlugin(
    name = "AndroidVoice",
    permissions = [
        Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO]),
        Permission(alias = "notifications", strings = [Manifest.permission.POST_NOTIFICATIONS]),
    ],
)
class AndroidVoicePlugin : Plugin() {
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                BackgroundVoiceService.EVENT_PARTIAL -> {
                    notifyListeners("speechPartial", JSObject().put("text", intent.getStringExtra(BackgroundVoiceService.EXTRA_TEXT).orEmpty()))
                }
                BackgroundVoiceService.EVENT_RESULT -> {
                    val alternatives = intent.getStringArrayListExtra(BackgroundVoiceService.EXTRA_ALTERNATIVES) ?: arrayListOf()
                    val values = JSArray()
                    alternatives.forEach { values.put(it) }
                    notifyListeners("speechResult", JSObject().put("alternatives", values))
                }
                BackgroundVoiceService.EVENT_ERROR -> {
                    notifyListeners("speechError", JSObject().put("code", intent.getStringExtra(BackgroundVoiceService.EXTRA_CODE).orEmpty()))
                }
                BackgroundVoiceService.EVENT_RECOGNITION_ENDED -> notifyListeners("recognitionEnded", JSObject())
                BackgroundVoiceService.EVENT_SPEECH_FINISHED -> {
                    notifyListeners("speechFinished", JSObject().put("utteranceId", intent.getStringExtra(BackgroundVoiceService.EXTRA_UTTERANCE_ID).orEmpty()))
                }
                BackgroundVoiceService.EVENT_STATUS -> {
                    notifyListeners("status", JSObject().put("status", intent.getStringExtra(BackgroundVoiceService.EXTRA_STATUS).orEmpty()))
                }
            }
        }
    }

    override fun load() {
        val filter = IntentFilter().apply {
            addAction(BackgroundVoiceService.EVENT_PARTIAL)
            addAction(BackgroundVoiceService.EVENT_RESULT)
            addAction(BackgroundVoiceService.EVENT_ERROR)
            addAction(BackgroundVoiceService.EVENT_RECOGNITION_ENDED)
            addAction(BackgroundVoiceService.EVENT_SPEECH_FINISHED)
            addAction(BackgroundVoiceService.EVENT_STATUS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            context.registerReceiver(receiver, filter)
        }
    }

    override fun handleOnDestroy() {
        try {
            context.unregisterReceiver(receiver)
        } catch (_: IllegalArgumentException) {
            // Receiver was not registered.
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun startListening(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "afterMicrophonePermission")
            return
        }
        requestNotificationsOrStart(call)
    }

    @PermissionCallback
    private fun afterMicrophonePermission(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Microphone permission is required for voice chess.")
            return
        }
        requestNotificationsOrStart(call)
    }

    @PermissionCallback
    private fun afterNotificationPermission(call: PluginCall) {
        startServiceAction(call, BackgroundVoiceService.ACTION_LISTEN)
    }

    private fun requestNotificationsOrStart(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            getPermissionState("notifications") != PermissionState.GRANTED
        ) {
            requestPermissionForAlias("notifications", call, "afterNotificationPermission")
        } else {
            startServiceAction(call, BackgroundVoiceService.ACTION_LISTEN)
        }
    }

    @PluginMethod
    fun pauseListening(call: PluginCall) {
        sendServiceAction(BackgroundVoiceService.ACTION_PAUSE)
        call.resolve()
    }

    @PluginMethod
    fun speak(call: PluginCall) {
        val text = call.getString("text")?.trim().orEmpty()
        val utteranceId = call.getString("utteranceId")?.trim().orEmpty()
        if (text.isEmpty() || utteranceId.isEmpty()) {
            call.reject("Text and utteranceId are required.")
            return
        }
        val intent = serviceIntent(BackgroundVoiceService.ACTION_SPEAK)
            .putExtra(BackgroundVoiceService.EXTRA_TEXT, text)
            .putExtra(BackgroundVoiceService.EXTRA_UTTERANCE_ID, utteranceId)
        startForegroundService(intent)
        call.resolve()
    }

    @PluginMethod
    fun stopSpeaking(call: PluginCall) {
        sendServiceAction(BackgroundVoiceService.ACTION_STOP_SPEAKING)
        call.resolve()
    }

    @PluginMethod
    fun stopService(call: PluginCall) {
        context.stopService(Intent(context, BackgroundVoiceService::class.java))
        call.resolve()
    }

    private fun startServiceAction(call: PluginCall, action: String) {
        try {
            startForegroundService(serviceIntent(action))
            call.resolve()
        } catch (error: RuntimeException) {
            call.reject(error.message ?: "Could not start background voice service.")
        }
    }

    private fun sendServiceAction(action: String) {
        try {
            context.startService(serviceIntent(action))
        } catch (_: RuntimeException) {
            // The service may already be stopped.
        }
    }

    private fun startForegroundService(intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(context, intent)
        } else {
            context.startService(intent)
        }
    }

    private fun serviceIntent(action: String) = Intent(context, BackgroundVoiceService::class.java).setAction(action)
}
