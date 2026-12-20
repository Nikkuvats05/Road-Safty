package com.roadsafety.app.network

import com.google.gson.annotations.SerializedName
import okhttp3.OkHttpClient
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.POST
import java.util.concurrent.TimeUnit

data class CrashAlertPayload(
    @SerializedName("crash_id") val crash_id: String,
    @SerializedName("latitude") val latitude: Double,
    @SerializedName("longitude") val longitude: Double,
    @SerializedName("timestamp") val timestamp: String,
    @SerializedName("victim_count") val victim_count: Int = 1,
    @SerializedName("injury_severity") val injury_severity: String? = null,
    @SerializedName("vehicle_type") val vehicle_type: String? = null,
    @SerializedName("photo_url") val photo_url: String? = null,
    @SerializedName("hospital_status") val hospital_status: String = "pending",
    @SerializedName("referral_hospital_id") val referral_hospital_id: String? = null,
    @SerializedName("contact_number") val contact_number: String,
    @SerializedName("emergency_contacts") val emergency_contacts: List<String>? = null
)

interface CrashApiService {
    @POST("crash/alert")
    suspend fun sendCrashAlert(@Body payload: CrashAlertPayload): Response<Unit>
}

object ApiClient {
    private const val BASE_URL = "https://road-safty-hack.onrender.com/"

    private val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(60, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }

    val service: CrashApiService by lazy {
        Retrofit.Builder()
            .baseUrl(BASE_URL)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
            .create(CrashApiService::class.java)
    }
}