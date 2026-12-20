package com.roadsafety.app.ui

import android.app.NotificationManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.CountDownTimer
import android.telephony.SmsManager
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.google.gson.Gson
import com.roadsafety.app.MainActivity
import com.roadsafety.app.R
import com.roadsafety.app.network.ApiClient
import com.roadsafety.app.network.CrashAlertPayload
import com.roadsafety.app.service.CrashDetectionService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class CancelAlertActivity : AppCompatActivity() {

    private var countDownTimer: CountDownTimer? = null
    private var alarmPlayer: MediaPlayer? = null
    private var isCanceled = false

    private var latitude: Double = 0.0
    private var longitude: Double = 0.0

    private lateinit var tvTitle: TextView
    private lateinit var tvCountdown: TextView
    private lateinit var tvStatus: TextView
    private lateinit var tvCrashId: TextView
    private lateinit var btnSafe: Button
    private lateinit var btnClose: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CrashDetectionService.isAlertActivityVisible = true
        enableLockScreenDisplay()
        setContentView(R.layout.activity_cancel_alert)

        // Dismiss popup notification once screen opens
        getSystemService(NotificationManager::class.java)
            ?.cancel(CrashDetectionService.ALERT_NOTIFICATION_ID)

        latitude = intent.getDoubleExtra("latitude", CrashDetectionService.latestLatitude)
        longitude = intent.getDoubleExtra("longitude", CrashDetectionService.latestLongitude)
        val reason = intent.getStringExtra("trigger_reason") ?: "Impact Detected"

        tvTitle = findViewById(R.id.tvTitle)
        tvCountdown = findViewById(R.id.tvCountdown)
        tvStatus = findViewById(R.id.tvStatus)
        tvCrashId = findViewById(R.id.tvCrashId)
        btnSafe = findViewById(R.id.btnIAmSafe)
        btnClose = findViewById(R.id.btnClose)

        tvTitle.text = "CRASH DETECTED!"
        tvStatus.text = "$reason.\nSending emergency alert in 20 seconds unless canceled."

        startLoudAlarm()

        countDownTimer = object : CountDownTimer(20_000L, 1_000L) {
            override fun onTick(millisUntilFinished: Long) {
                val seconds = (millisUntilFinished / 1000) + 1
                tvCountdown.text = "$seconds"
            }

            override fun onFinish() {
                stopLoudAlarm()
                if (!isCanceled) {
                    tvCountdown.text = "0"
                    btnSafe.isEnabled = false
                    tvStatus.text = "Dispatching emergency alert..."
                    dispatchCrashAlert()
                }
            }
        }.start()

        btnSafe.setOnClickListener {
            isCanceled = true
            countDownTimer?.cancel()
            stopLoudAlarm()
            Toast.makeText(this, "Alert canceled. Stay safe!", Toast.LENGTH_SHORT).show()
            finish()
        }

        btnClose.setOnClickListener {
            finish()
        }
    }

    private fun enableLockScreenDisplay() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun startLoudAlarm() {
        try {
            val alarmUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)

            alarmPlayer = MediaPlayer().apply {
                setDataSource(applicationContext, alarmUri)
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                isLooping = true
                prepare()
                start()
            }
        } catch (_: Exception) {
            // Safe fallback if device has no default alarm ringtone
        }
    }

    private fun stopLoudAlarm() {
        alarmPlayer?.let {
            try {
                if (it.isPlaying) it.stop()
                it.release()
            } catch (_: Exception) {}
        }
        alarmPlayer = null
    }

    private fun getSavedUserContact(): String {
        val prefs = getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(MainActivity.KEY_CONTACT_NUMBER, "")?.trim()
        return if (!saved.isNullOrEmpty()) saved else "+919876543210"
    }

    private fun getSavedEmergencyContacts(): List<String> {
        val prefs = getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE)
        return listOf(
            prefs.getString(MainActivity.KEY_EMERGENCY_AMBULANCE, "108") ?: "",
            prefs.getString(MainActivity.KEY_EMERGENCY_FAMILY, "") ?: "",
            prefs.getString(MainActivity.KEY_EMERGENCY_POLICE, "112") ?: ""
        ).map { it.trim() }.filter { it.isNotEmpty() }.distinct()
    }

    private fun buildPayload(): CrashAlertPayload {
        val isoFormatter = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val generatedCrashId = "CRASH_${System.currentTimeMillis().toString().takeLast(6)}"
        val safeLat = if (latitude != 0.0) latitude else 28.6304
        val safeLng = if (longitude != 0.0) longitude else 77.2177

        return CrashAlertPayload(
            crash_id = generatedCrashId,
            latitude = safeLat,
            longitude = safeLng,
            timestamp = isoFormatter.format(Date()),
            victim_count = 1,
            injury_severity = null,
            vehicle_type = null,
            photo_url = null,
            hospital_status = "pending",
            referral_hospital_id = null,
            contact_number = getSavedUserContact(),
            emergency_contacts = getSavedEmergencyContacts()
        )
    }

    private fun showDispatchedUi(title: String, statusText: String, crashId: String) {
        tvTitle.text = title
        tvStatus.text = statusText
        tvCrashId.text = "Case ID: $crashId (Tap to Copy)"
        tvCrashId.visibility = View.VISIBLE
        btnSafe.visibility = View.GONE
        btnClose.visibility = View.VISIBLE

        tvCrashId.setOnClickListener {
            val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboard.setPrimaryClip(ClipData.newPlainText("Crash ID", crashId))
            Toast.makeText(this, "Copied $crashId", Toast.LENGTH_SHORT).show()
        }
    }

    private fun dispatchCrashAlert() {
        val payload = buildPayload()

        if (isInternetAvailable()) {
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val response = ApiClient.service.sendCrashAlert(payload)
                    withContext(Dispatchers.Main) {
                        if (response.isSuccessful) {
                            showDispatchedUi(
                                "ALERT SENT (ONLINE)",
                                "Emergency alert dispatched to Crash2Care backend & saved SMS contacts.",
                                payload.crash_id
                            )
                        } else {
                            sendOfflineSmsFallback(payload)
                        }
                    }
                } catch (_: Exception) {
                    withContext(Dispatchers.Main) {
                        sendOfflineSmsFallback(payload)
                    }
                }
            }
        } else {
            sendOfflineSmsFallback(payload)
        }
    }

    private fun sendOfflineSmsFallback(payload: CrashAlertPayload) {
        val recipients = getSavedEmergencyContacts()
        val mapsLink = "https://maps.google.com/?q=${payload.latitude},${payload.longitude}"
        val jsonCompact = Gson().toJson(payload)
        val smsBody = "CRASH_ALERT [${payload.crash_id}] Loc: $mapsLink | Contact: ${payload.contact_number} | $jsonCompact"

        val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        }

        try {
            for (recipient in recipients) {
                val parts = smsManager.divideMessage(smsBody)
                smsManager.sendMultipartTextMessage(recipient, null, parts, null, null)
            }
            showDispatchedUi(
                "OFFLINE SMS SENT",
                "No data connection — Native SIM SMS sent to ${recipients.joinToString(", ")}.",
                payload.crash_id
            )
        } catch (e: Exception) {
            showDispatchedUi(
                "SMS PERMISSION ERROR",
                "Offline SMS failed: ${e.message}. Grant SEND_SMS permission in Settings.",
                payload.crash_id
            )
        }
    }

    private fun isInternetAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    override fun onDestroy() {
        super.onDestroy()
        countDownTimer?.cancel()
        stopLoudAlarm()
        CrashDetectionService.isAlertActivityVisible = false
        CrashDetectionService.isAlertTriggered = false
    }
}