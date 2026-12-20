package com.roadsafety.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.roadsafety.app.service.CrashDetectionService
import com.roadsafety.app.ui.CancelAlertActivity

class MainActivity : AppCompatActivity() {

    companion object {
        const val PREFS_NAME = "crash2care_prefs"
        const val KEY_CONTACT_NUMBER = "contact_number"
        const val KEY_EMERGENCY_AMBULANCE = "emergency_ambulance"
        const val KEY_EMERGENCY_FAMILY = "emergency_family"
        const val KEY_EMERGENCY_POLICE = "emergency_police"
    }

    private lateinit var etContactNumber: EditText
    private lateinit var etAmbulanceNumber: EditText
    private lateinit var etFamilyNumber: EditText
    private lateinit var etPoliceNumber: EditText
    private lateinit var tvServiceStatus: TextView
    private lateinit var btnToggleService: Button

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val fineLocationGranted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (fineLocationGranted) {
            checkOverlayAndStartService()
        } else {
            Toast.makeText(
                this,
                "Location permission is required for Crash2Care Guard.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        etContactNumber = findViewById(R.id.etContactNumber)
        etAmbulanceNumber = findViewById(R.id.etAmbulanceNumber)
        etFamilyNumber = findViewById(R.id.etFamilyNumber)
        etPoliceNumber = findViewById(R.id.etPoliceNumber)
        tvServiceStatus = findViewById(R.id.tvServiceStatus)
        btnToggleService = findViewById(R.id.btnToggleService)
        val btnSaveSettings = findViewById<Button>(R.id.btnSaveSettings)
        val btnSimulateCrash = findViewById<Button>(R.id.btnSimulateCrash)
        val btnOpenWebPortal = findViewById<Button>(R.id.btnOpenWebPortal)

        loadSavedSettings()
        updateServiceUi()

        btnSaveSettings.setOnClickListener {
            saveSettings(showToast = true)
        }

        btnToggleService.setOnClickListener {
            if (CrashDetectionService.isServiceRunning) {
                stopCrashService()
            } else {
                saveSettings(showToast = false)
                requestPermissionsAndStart()
            }
        }

        btnSimulateCrash.setOnClickListener {
            saveSettings(showToast = false)
            CrashDetectionService.isAlertTriggered = true
            val intent = Intent(this, CancelAlertActivity::class.java).apply {
                putExtra("latitude", CrashDetectionService.latestLatitude)
                putExtra("longitude", CrashDetectionService.latestLongitude)
                putExtra("trigger_reason", "Simulated Crash Test")
            }
            startActivity(intent)
        }

        btnOpenWebPortal.setOnClickListener {
            val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://crash2care.vercel.app/"))
            startActivity(webIntent)
        }
    }

    override fun onResume() {
        super.onResume()
        updateServiceUi()
    }

    private fun loadSavedSettings() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        etContactNumber.setText(prefs.getString(KEY_CONTACT_NUMBER, ""))
        etAmbulanceNumber.setText(prefs.getString(KEY_EMERGENCY_AMBULANCE, "108"))
        etFamilyNumber.setText(prefs.getString(KEY_EMERGENCY_FAMILY, ""))
        etPoliceNumber.setText(prefs.getString(KEY_EMERGENCY_POLICE, "112"))
    }

    private fun saveSettings(showToast: Boolean) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(KEY_CONTACT_NUMBER, etContactNumber.text.toString().trim())
            .putString(KEY_EMERGENCY_AMBULANCE, etAmbulanceNumber.text.toString().trim())
            .putString(KEY_EMERGENCY_FAMILY, etFamilyNumber.text.toString().trim())
            .putString(KEY_EMERGENCY_POLICE, etPoliceNumber.text.toString().trim())
            .apply()

        if (showToast) {
            Toast.makeText(this, "Emergency contacts saved on device.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun requiredPermissions(): Array<String> {
        val list = mutableListOf(
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.SEND_SMS
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            list.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return list.toTypedArray()
    }

    private fun requestPermissionsAndStart() {
        val missing = requiredPermissions().filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            checkOverlayAndStartService()
        } else {
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    private fun checkOverlayAndStartService() {
        // Required so full-screen red alert opens 100% of the time over Home & Lock screen
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(
                this,
                "Please enable 'Allow display over other apps' for Crash2Care, then tap Start again.",
                Toast.LENGTH_LONG
            ).show()
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
            return
        }
        startCrashService()
    }

    private fun startCrashService() {
        val serviceIntent = Intent(this, CrashDetectionService::class.java)
        ContextCompat.startForegroundService(this, serviceIntent)
        CrashDetectionService.isServiceRunning = true
        updateServiceUi()
        Toast.makeText(
            this,
            "Crash2Care Guard ACTIVE — Full-Screen Alert Ready!",
            Toast.LENGTH_LONG
        ).show()
    }

    private fun stopCrashService() {
        stopService(Intent(this, CrashDetectionService::class.java))
        CrashDetectionService.isServiceRunning = false
        updateServiceUi()
        Toast.makeText(this, "Crash2Care Guard stopped.", Toast.LENGTH_SHORT).show()
    }

    private fun updateServiceUi() {
        val hasOverlay = Settings.canDrawOverlays(this)
        when {
            CrashDetectionService.isServiceRunning -> {
                tvServiceStatus.text = if (hasOverlay) {
                    "Status: ACTIVE (Full-Screen Alert READY)"
                } else {
                    "Status: ACTIVE (Enable 'Display over other apps' for full-screen)"
                }
                tvServiceStatus.setTextColor(0xFF4ADE80.toInt())
                btnToggleService.text = "Stop Crash Detection Guard"
            }
            !hasOverlay -> {
                tvServiceStatus.text = "Status: INACTIVE — Tap below to allow Full-Screen Alert"
                tvServiceStatus.setTextColor(0xFFFBBF24.toInt())
                btnToggleService.text = "Allow Full-Screen Popup & Start"
            }
            else -> {
                tvServiceStatus.text = "Status: INACTIVE (Full-Screen Alert READY)"
                tvServiceStatus.setTextColor(0xFFF87171.toInt())
                btnToggleService.text = "Start Crash Detection Guard"
            }
        }
    }
}