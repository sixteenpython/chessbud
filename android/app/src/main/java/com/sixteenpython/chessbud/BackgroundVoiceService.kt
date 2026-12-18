package com.sixteenpython.chessbud

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.Locale

class BackgroundVoiceService : Service() {
    companion object {
        const val ACTION_LISTEN = "com.sixteenpython.chessbud.LISTEN"
        const val ACTION_PAUSE = "com.sixteenpython.chessbud.PAUSE"
        const val ACTION_SPEAK = "com.sixteenpython.chessbud.SPEAK"
        const val ACTION_STOP_SPEAKING = "com.sixteenpython.chessbud.STOP_SPEAKING"
        const val ACTION_STOP = "com.sixteenpython.chessbud.STOP"

        const val EVENT_PARTIAL = "com.sixteenpython.chessbud.SPEECH_PARTIAL"
        const val EVENT_RESULT = "com.sixteenpython.chessbud.SPEECH_RESULT"
        const val EVENT_ERROR = "com.sixteenpython.chessbud.SPEECH_ERROR"
        const val EVENT_RECOGNITION_ENDED = "com.sixteenpython.chessbud.RECOGNITION_ENDED"
        const val EVENT_SPEECH_FINISHED = "com.sixteenpython.chessbud.SPEECH_FINISHED"
        const val EVENT_STATUS = "com.sixteenpython.chessbud.STATUS"

        const val EXTRA_TEXT = "text"
        const val EXTRA_UTTERANCE_ID = "utteranceId"
        const val EXTRA_ALTERNATIVES = "alternatives"
        const val EXTRA_CODE = "code"
        const val EXTRA_STATUS = "status"

        private const val CHANNEL_ID = "chessbud_voice_session"
        private const val NOTIFICATION_ID = 4101
    }

    private var speechRecognizer: SpeechRecognizer? = null
    private var textToSpeech: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: Pair<String, String>? = null
    private var currentUtteranceId: String? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var listening = false
    private var foregroundStarted = false
    private var status = "Voice session active"

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        acquireWakeLock()
        textToSpeech = TextToSpeech(this) { result ->
            ttsReady = result == TextToSpeech.SUCCESS
            if (ttsReady) {
                textToSpeech?.language = Locale.US
                textToSpeech?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) = Unit
                    override fun onDone(utteranceId: String?) {
                        utteranceId?.let { emitSpeechFinished(it) }
                    }
                    @Deprecated("Deprecated by Android")
                    override fun onError(utteranceId: String?) {
                        utteranceId?.let { emitSpeechFinished(it) }
                    }
                    override fun onError(utteranceId: String?, errorCode: Int) {
                        utteranceId?.let { emitSpeechFinished(it) }
                    }
                })
                pendingSpeech?.let { (text, id) -> speakNow(text, id) }
                pendingSpeech = null
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_LISTEN
        if (action == ACTION_STOP) {
            stopSession()
            return START_NOT_STICKY
        }
        if ((action == ACTION_PAUSE || action == ACTION_STOP_SPEAKING) && !foregroundStarted) {
            stopSelf()
            return START_NOT_STICKY
        }

        val serviceType = when (action) {
            ACTION_SPEAK -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            else -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, buildNotification(), serviceType)
            } else {
                startForeground(NOTIFICATION_ID, buildNotification())
            }
            foregroundStarted = true
        } catch (error: SecurityException) {
            emit(EVENT_ERROR) { putExtra(EXTRA_CODE, "not-allowed") }
            stopSession()
            return START_NOT_STICKY
        }

        when (action) {
            ACTION_LISTEN -> startRecognition()
            ACTION_PAUSE -> pauseRecognition()
            ACTION_SPEAK -> {
                val text = intent?.getStringExtra(EXTRA_TEXT).orEmpty()
                val utteranceId = intent?.getStringExtra(EXTRA_UTTERANCE_ID).orEmpty()
                if (text.isNotBlank() && utteranceId.isNotBlank()) speak(text, utteranceId)
            }
            ACTION_STOP_SPEAKING -> stopSpeech()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        // The foreground voice session is intentionally kept alive when the
        // Activity is swiped away or covered by another app.
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        listening = false
        speechRecognizer?.destroy()
        speechRecognizer = null
        pendingSpeech = null
        currentUtteranceId = null
        textToSpeech?.stop()
        textToSpeech?.shutdown()
        textToSpeech = null
        if (wakeLock?.isHeld == true) wakeLock?.release()
        wakeLock = null
        super.onDestroy()
    }

    private fun startRecognition() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            emit(EVENT_ERROR) { putExtra(EXTRA_CODE, "not-allowed") }
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            emit(EVENT_ERROR) { putExtra(EXTRA_CODE, "service-not-available") }
            return
        }

        pauseRecognition()
        status = "Listening for a chess move"
        listening = true
        updateNotification()

        val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
        speechRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: android.os.Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: android.os.Bundle?) = Unit

            override fun onPartialResults(partialResults: android.os.Bundle?) {
                val text = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    .orEmpty()
                if (text.isNotBlank()) emit(EVENT_PARTIAL) { putExtra(EXTRA_TEXT, text) }
            }

            override fun onResults(results: android.os.Bundle?) {
                val alternatives = results
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?: arrayListOf()
                finishRecognition()
                emit(EVENT_RESULT) { putStringArrayListExtra(EXTRA_ALTERNATIVES, alternatives) }
                emit(EVENT_RECOGNITION_ENDED)
            }

            override fun onError(error: Int) {
                finishRecognition()
                emit(EVENT_ERROR) { putExtra(EXTRA_CODE, errorCode(error)) }
                emit(EVENT_RECOGNITION_ENDED)
            }
        })

        val request = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.US.toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, Locale.US.toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        }
        try {
            recognizer.startListening(request)
        } catch (error: RuntimeException) {
            finishRecognition()
            emit(EVENT_ERROR) { putExtra(EXTRA_CODE, "client") }
            emit(EVENT_RECOGNITION_ENDED)
        }
    }

    private fun finishRecognition() {
        listening = false
        speechRecognizer?.destroy()
        speechRecognizer = null
        status = "Processing move"
        updateNotification()
    }

    private fun pauseRecognition() {
        listening = false
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: RuntimeException) {
            // The recognition service may already have released its session.
        }
        speechRecognizer = null
        status = "Voice session active"
        updateNotification()
    }

    private fun speak(text: String, utteranceId: String) {
        status = "Speaking ChessBud's move"
        currentUtteranceId?.let { oldId ->
            textToSpeech?.stop()
            emitSpeechFinished(oldId)
        }
        if (!ttsReady) {
            pendingSpeech = text to utteranceId
            updateNotification()
            return
        }
        speakNow(text, utteranceId)
    }

    private fun speakNow(text: String, utteranceId: String) {
        currentUtteranceId = utteranceId
        updateNotification()
        val result = textToSpeech?.speak(text, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        if (result == TextToSpeech.ERROR) emitSpeechFinished(utteranceId)
    }

    private fun stopSpeech() {
        pendingSpeech = null
        val id = currentUtteranceId
        currentUtteranceId = null
        textToSpeech?.stop()
        if (id != null) emitSpeechFinished(id)
        status = if (listening) "Listening for a chess move" else "Voice session active"
        updateNotification()
    }

    private fun emitSpeechFinished(utteranceId: String) {
        if (currentUtteranceId == utteranceId) currentUtteranceId = null
        emit(EVENT_SPEECH_FINISHED) { putExtra(EXTRA_UTTERANCE_ID, utteranceId) }
        status = if (listening) "Listening for a chess move" else "Voice session active"
        updateNotification()
    }

    private fun errorCode(error: Int): String = when (error) {
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
        SpeechRecognizer.ERROR_NETWORK,
        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
        SpeechRecognizer.ERROR_NO_MATCH,
        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "busy"
        SpeechRecognizer.ERROR_CLIENT -> "client"
        else -> "unknown"
    }

    private fun stopSession() {
        pauseRecognition()
        stopSpeech()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        foregroundStarted = false
        status = "Voice session stopped"
        emit(EVENT_RECOGNITION_ENDED)
        emit(EVENT_STATUS) { putExtra(EXTRA_STATUS, status) }
        stopSelf()
    }

    private fun acquireWakeLock() {
        val powerManager = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "$packageName:ChessBudVoice").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(CHANNEL_ID, "ChessBud voice session", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shows when ChessBud is listening or speaking in the background."
                setSound(null, null)
                enableVibration(false)
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val contentIntent = launchIntent?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }
        val stopIntent = Intent(this, BackgroundVoiceService::class.java).setAction(ACTION_STOP)
        val stopPendingIntent = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("ChessBud voice chess")
            .setContentText(status)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPendingIntent)
            .build()
    }

    private fun updateNotification() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, buildNotification())
        emit(EVENT_STATUS) { putExtra(EXTRA_STATUS, status) }
    }

    private inline fun emit(action: String, extras: Intent.() -> Unit = {}) {
        val event = Intent(action).setPackage(packageName).apply(extras)
        sendBroadcast(event)
    }
}
