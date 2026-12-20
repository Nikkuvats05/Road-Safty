package com.roadsafety.app.service

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.roadsafety.app.ui.CancelAlertActivity
import kotlin.math.sqrt

class CrashDetectionService : Service(), SensorEventListener {

    companion object {
        @Volatile var isServiceRunning = false
        @Volatile var isAlertTriggered = false
        @Volatile var isAlertActivityVisible = false
        @Volatile var latestLatitude = 0.0
        @Volatile var latestLongitude = 0.0
        const val ALERT_NOTIFICATION_ID = 102
    }

    private lateinit var sensorManager: SensorManager
    private lateinit var fusedLocationClient: FusedLocationProviderClient
    private var cpuWakeLock: PowerManager.WakeLock? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    // Tuned thresholds for reliable Shake + Drop + Real Crash detection
    private val FREE_FALL_THRESHOLD = 0.45f      // Near 0G when phone is falling
    private val DROP_IMPACT_THRESHOLD = 2.2f     // Impact right after free-fall
    private val SHAKE_IMPACT_THRESHOLD = 2.6f    // Strong shake / sudden impact
    private val GYRO_THRESHOLD = 2.5f            // Sudden rotation (rad/s)
    private val SPEED_DROP_THRESHOLD = 15.0f     // Sudden GPS speed drop (km/h)

    private var lastGyroMagnitude = 0f
    private var previousSpeedKmph = 0f

    // Drop & Shake state tracking
    private var lastFreeFallTimeMs = 0L
    private var lastShakeSpikeTimeMs = 0L
    private var shakeSpikeCount = 0

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val location = result.lastLocation ?: return
            latestLatitude = location.latitude
            latestLongitude = location.longitude

            val currentSpeedKmph = location.speed * 3.6f
            val speedDrop = previousSpeedKmph - currentSpeedKmph
            if (speedDrop >= SPEED_DROP_THRESHOLD && lastGyroMagnitude >= GYRO_THRESHOLD) {
                triggerCancelationScreen("Sudden Speed Drop Detected")
            }
            previousSpeedKmph = currentSpeedKmph
        }
    }

    override fun onCreate() {
        super.onCreate()
        isServiceRunning = true
        isAlertTriggered = false
        isAlertActivityVisible = false
        startForegroundNotification()
        acquireCpuWakeLock()

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val accelerometer = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        val gyroscope = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)

        accelerometer?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }
        gyroscope?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME)
        }

        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        startLocationUpdates()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        return START_STICKY
    }

    private fun acquireCpuWakeLock() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            cpuWakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Crash2Care::SensorGuardWakeLock"
            ).apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (e: Exception) {
            Log.w("CrashDetectionService", "CPU WakeLock error: ${e.message}")
        }
    }

    private fun wakeScreenNow() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val screenLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                    PowerManager.ACQUIRE_CAUSES_WAKEUP or
                    PowerManager.ON_AFTER_RELEASE,
                "Crash2Care::EmergencyScreenWake"
            )
            screenLock.acquire(8_000L)
        } catch (e: Exception) {
            Log.w("CrashDetectionService", "Screen WakeLock error: ${e.message}")
        }
    }

    private fun hasLocationPermission(): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            this, Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            this, Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    private fun startLocationUpdates() {
        if (!hasLocationPermission()) {
            Log.w("CrashDetectionService", "Location permission missing.")
            return
        }
        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000L)
            .setMinUpdateIntervalMillis(2000L)
            .build()
        try {
            fusedLocationClient.lastLocation.addOnSuccessListener { loc ->
                if (loc != null && latestLatitude == 0.0) {
                    latestLatitude = loc.latitude
                    latestLongitude = loc.longitude
                }
            }
            fusedLocationClient.requestLocationUpdates(
                request, locationCallback, Looper.getMainLooper()
            )
        } catch (e: SecurityException) {
            Log.e("CrashDetectionService", "Location permission revoked: ${e.message}")
        }
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (isAlertTriggered) return

        val now = System.currentTimeMillis()
        when (event.sensor.type) {
            Sensor.TYPE_GYROSCOPE -> {
                val (gx, gy, gz) = event.values
                lastGyroMagnitude = sqrt(gx * gx + gy * gy + gz * gz)
            }
            Sensor.TYPE_ACCELEROMETER -> {
                val (ax, ay, az) = event.values
                val gForce = sqrt(ax * ax + ay * ay + az * az) / SensorManager.GRAVITY_EARTH

                // 1. Phone Drop Detection: Free-fall (< 0.45G) followed by impact (>= 2.2G) within 1.2s
                if (gForce < FREE_FALL_THRESHOLD) {
                    lastFreeFallTimeMs = now
                    return
                }
                if (now - lastFreeFallTimeMs in 80L..1200L && gForce >= DROP_IMPACT_THRESHOLD) {
                    lastFreeFallTimeMs = 0L
                    triggerCancelationScreen("Phone Drop Impact Detected")
                    return
                }

                // 2. Impact + Tilt Detection (Crash or vigorous shake with twist)
                if (gForce >= SHAKE_IMPACT_THRESHOLD && lastGyroMagnitude >= GYRO_THRESHOLD) {
                    triggerCancelationScreen("Severe Impact / Shake Detected")
                    return
                }

                // 3. Double-Shake Fallback (Works even on phones without gyroscope)
                if (gForce >= 2.5f) {
                    if (now - lastShakeSpikeTimeMs > 1000L) {
                        shakeSpikeCount = 1
                        lastShakeSpikeTimeMs = now
                    } else if (now - lastShakeSpikeTimeMs >= 160L) {
                        shakeSpikeCount += 1
                        lastShakeSpikeTimeMs = now
                        if (shakeSpikeCount >= 2) {
                            shakeSpikeCount = 0
                            triggerCancelationScreen("Emergency Shake Detected")
                        }
                    }
                }
            }
        }
    }

    private fun triggerCancelationScreen(reason: String) {
        if (isAlertTriggered) return
        isAlertTriggered = true
        isAlertActivityVisible = false

        // Wake up locked screen immediately
        wakeScreenNow()

        val alertIntent = Intent(this, CancelAlertActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
            putExtra("latitude", latestLatitude)
            putExtra("longitude", latestLongitude)
            putExtra("trigger_reason", reason)
        }

        // Launch full-screen red alert directly on Main thread (allowed everywhere once Overlay permission is ON)
        mainHandler.post {
            try {
                startActivity(alertIntent)
            } catch (e: Exception) {
                Log.w("CrashDetectionService", "Direct launch blocked: ${e.message}")
            }
        }

        // Backup high-priority full-screen notification (auto-dismissed once red screen opens)
        val alertChannelId = "crash_emergency_alert"
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                alertChannelId,
                "Emergency Crash Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                lockscreenVisibility = NotificationCompat.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(channel)
        }

        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            0,
            alertIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val alertNotification = NotificationCompat.Builder(this, alertChannelId)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setContentTitle("CRASH DETECTED!")
            .setContentText("$reason — Tap to open 20s cancel timer")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .setContentIntent(fullScreenPendingIntent)
            .build()

        nm.notify(ALERT_NOTIFICATION_ID, alertNotification)

        // Safety reset: if OS somehow blocked activity launch, allow re-trigger after 4 seconds
        mainHandler.postDelayed({
            if (!isAlertActivityVisible) {
                isAlertTriggered = false
            }
        }, 4_000L)
    }

    private fun startForegroundNotification() {
        val channelId = "crash_detection_channel"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Crash2Care Active Guard",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }

        val notification = NotificationCompat.Builder(this, channelId)
            .setContentTitle("Crash2Care Guard Active")
            .setContentText("Monitoring drop, shake, impact & live GPS")
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setOngoing(true)
            .build()

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(101, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            } else {
                startForeground(101, notification)
            }
        } catch (e: SecurityException) {
            Log.e("CrashDetectionService", "Cannot start foreground service: ${e.message}")
            stopSelf()
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onDestroy() {
        super.onDestroy()
        isServiceRunning = false
        sensorManager.unregisterListener(this)
        fusedLocationClient.removeLocationUpdates(locationCallback)
        cpuWakeLock?.let {
            if (it.isHeld) it.release()
        }
        cpuWakeLock = null
    }

    override fun onBind(intent: Intent?): IBinder? = null
}