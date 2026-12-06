package com.movebetter.physio.data.repository

import android.app.Activity
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.OAuthProvider
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.movebetter.physio.data.network.AuthApiClient
import com.movebetter.physio.data.storage.SessionStore
import com.movebetter.physio.data.storage.StoredUserSession
import kotlinx.coroutines.tasks.await

data class UserProfile(
    val uid: String,
    val email: String,
    val fullName: String,
    val phone: String = "",
    val clinicName: String = "",
    val role: String = "Admin"
)

sealed class AuthResult {
    data class Success(val user: UserProfile) : AuthResult()
    data class VerificationRequired(val email: String, val message: String) : AuthResult()
    data class Failure(val message: String) : AuthResult()
}

interface AuthGateway {
    suspend fun login(email: String, password: String): AuthResult
    suspend fun signup(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String
    ): AuthResult
    suspend fun signInWithGoogle(idToken: String): AuthResult
    suspend fun signInWithGoogleActivity(activity: Activity): AuthResult
    suspend fun resendVerificationEmail(email: String, password: String): Result<String>
    suspend fun forgotPassword(email: String): Result<String>
    suspend fun restoreSession(): UserProfile?
    fun getCachedSession(): StoredUserSession?
    fun logout()
}

class MoveBetterAuthRepository(
    private val sessionStore: SessionStore,
    private val apiClient: AuthApiClient = AuthApiClient()
) : AuthGateway {

    private val auth: FirebaseAuth = FirebaseAuth.getInstance()
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance()

    override suspend fun signup(
        fullName: String,
        phone: String,
        clinicName: String,
        email: String,
        password: String
    ): AuthResult {
        return try {
            val cleanEmail = email.trim()
            val cleanName = fullName.trim()
            val cleanPhone = phone.trim()
            val cleanClinic = clinicName.trim()

            // 1. Create account in Firebase Authentication
            val result = auth.createUserWithEmailAndPassword(cleanEmail, password).await()
            val firebaseUser = result.user ?: return AuthResult.Failure("Signup failed. Please try again.")

            // 2. Set Display Name
            val profileUpdates = UserProfileChangeRequest.Builder()
                .setDisplayName(cleanName)
                .build()
            firebaseUser.updateProfile(profileUpdates).await()

            // 3. Store user + clinic_name in Firebase Firestore
            val userMap = hashMapOf(
                "uid" to firebaseUser.uid,
                "full_name" to cleanName,
                "phone" to cleanPhone,
                "clinic_name" to cleanClinic,
                "email" to cleanEmail,
                "role" to "Admin",
                "welcome_email_sent" to false,
                "created_at" to System.currentTimeMillis()
            )
            db.collection("users").document(firebaseUser.uid).set(userMap).await()

            // 4. Send Firebase clickable verification link email
            firebaseUser.sendEmailVerification().await()

            // 5. Sign out until user clicks the verification link in email
            auth.signOut()

            AuthResult.VerificationRequired(
                email = cleanEmail,
                message = "Verification link sent to $cleanEmail! Please click the link in your email, then Sign In."
            )
        } catch (e: Exception) {
            AuthResult.Failure(e.localizedMessage ?: "Registration failed")
        }
    }

    override suspend fun login(email: String, password: String): AuthResult {
        return try {
            val cleanEmail = email.trim()
            val result = auth.signInWithEmailAndPassword(cleanEmail, password).await()
            val firebaseUser = result.user ?: return AuthResult.Failure("Login failed.")

            // Reload to get latest emailVerified status
            firebaseUser.reload().await()

            if (!firebaseUser.isEmailVerified) {
                auth.signOut()
                return AuthResult.VerificationRequired(
                    email = cleanEmail,
                    message = "Please verify your email first! Check your inbox for the verification link."
                )
            }

            // Fetch Firestore profile
            val docRef = db.collection("users").document(firebaseUser.uid)
            val snapshot = docRef.get().await()

            val fullName = snapshot.getString("full_name") ?: (firebaseUser.displayName ?: "Doctor")
            val phone = snapshot.getString("phone") ?: ""
            val clinicName = snapshot.getString("clinic_name") ?: ""
            val role = snapshot.getString("role") ?: "Admin"
            val welcomeSent = snapshot.getBoolean("welcome_email_sent") ?: false

            // If email just got verified & welcome email not sent yet -> send via local server
            if (!welcomeSent) {
                val mailRes = try {
                    apiClient.sendWelcomeEmail(
                        email = cleanEmail,
                        fullName = fullName,
                        clinicName = clinicName
                    )
                } catch (_: Exception) {
                    Result.failure(Exception("Offline"))
                }
                if (mailRes.isSuccess) {
                    docRef.set(mapOf("welcome_email_sent" to true), SetOptions.merge()).await()
                }
            }

            val token = firebaseUser.getIdToken(false).await().token ?: ""
            sessionStore.save(
                token = token,
                uid = firebaseUser.uid,
                email = cleanEmail,
                fullName = fullName,
                role = role
            )

            AuthResult.Success(
                UserProfile(
                    uid = firebaseUser.uid,
                    email = cleanEmail,
                    fullName = fullName,
                    phone = phone,
                    clinicName = clinicName,
                    role = role
                )
            )
        } catch (e: Exception) {
            AuthResult.Failure(e.localizedMessage ?: "Authentication failed")
        }
    }

    override suspend fun signInWithGoogle(idToken: String): AuthResult {
        return try {
            val credential = GoogleAuthProvider.getCredential(idToken, null)
            val result = auth.signInWithCredential(credential).await()
            val firebaseUser = result.user ?: return AuthResult.Failure("Google Sign-In failed.")
            completeGoogleUserSetup(firebaseUser)
        } catch (e: Exception) {
            val code = (e as? FirebaseAuthException)?.errorCode ?: e.javaClass.simpleName
            AuthResult.Failure("[$code] ${e.localizedMessage ?: "Google Sign-In failed"}")
        }
    }

    override suspend fun signInWithGoogleActivity(activity: Activity): AuthResult {
        android.util.Log.d("GOOGLE_LOGIN", "Credential Manager version running")
        return try {
            val credentialManager = CredentialManager.create(activity)

            val option = GetGoogleIdOption.Builder()
                .setFilterByAuthorizedAccounts(false)
                .setServerClientId("YOUR_WEB_CLIENT_ID.apps.googleusercontent.com")
                .build()

            val request = GetCredentialRequest.Builder()
                .addCredentialOption(option)
                .build()

            val response = credentialManager.getCredential(activity, request)
            val googleCred = GoogleIdTokenCredential.createFrom(response.credential.data)
            val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)

            val result = auth.signInWithCredential(firebaseCred).await()
            val firebaseUser = result.user ?: return AuthResult.Failure("Google Sign-In failed.")
            completeGoogleUserSetup(firebaseUser)
        } catch (e: GetCredentialCancellationException) {
            AuthResult.Failure("Google Sign-In cancelled.")
        } catch (e: GetCredentialException) {
            AuthResult.Failure("[${e.type}] ${e.message ?: "No Google account found on this device."}")
        } catch (e: Exception) {
            val code = (e as? FirebaseAuthException)?.errorCode ?: e.javaClass.simpleName
            AuthResult.Failure("[$code] ${e.localizedMessage ?: "Google Sign-In failed"}")
        }
    }

    private suspend fun completeGoogleUserSetup(firebaseUser: com.google.firebase.auth.FirebaseUser): AuthResult {
        val cleanEmail = firebaseUser.email ?: ""
        val defaultName = firebaseUser.displayName ?: "Doctor"
        val docRef = db.collection("users").document(firebaseUser.uid)
        val snapshot = docRef.get().await()

        val fullName: String
        val phone: String
        val clinicName: String
        val role: String

        if (!snapshot.exists()) {
            fullName = defaultName
            phone = firebaseUser.phoneNumber ?: ""
            clinicName = ""
            role = "Admin"

            val userMap = hashMapOf(
                "uid" to firebaseUser.uid,
                "full_name" to fullName,
                "phone" to phone,
                "clinic_name" to clinicName,
                "email" to cleanEmail,
                "role" to role,
                "welcome_email_sent" to true,
                "created_at" to System.currentTimeMillis()
            )
            docRef.set(userMap).await()

            if (cleanEmail.isNotBlank()) {
                try {
                    apiClient.sendWelcomeEmail(
                        email = cleanEmail,
                        fullName = fullName,
                        clinicName = clinicName
                    )
                } catch (_: Exception) {
                    // Ignore if local server is offline
                }
            }
        } else {
            fullName = snapshot.getString("full_name") ?: defaultName
            phone = snapshot.getString("phone") ?: ""
            clinicName = snapshot.getString("clinic_name") ?: ""
            role = snapshot.getString("role") ?: "Admin"
        }

        val token = firebaseUser.getIdToken(false).await().token ?: ""
        sessionStore.save(
            token = token,
            uid = firebaseUser.uid,
            email = cleanEmail,
            fullName = fullName,
            role = role
        )

        return AuthResult.Success(
            UserProfile(
                uid = firebaseUser.uid,
                email = cleanEmail,
                fullName = fullName,
                phone = phone,
                clinicName = clinicName,
                role = role
            )
        )
    }

    override suspend fun resendVerificationEmail(email: String, password: String): Result<String> {
        return try {
            val res = auth.signInWithEmailAndPassword(email.trim(), password).await()
            val user = res.user ?: return Result.failure(Exception("User not found"))
            if (user.isEmailVerified) {
                auth.signOut()
                return Result.success("Email is already verified! You can Sign In now.")
            }
            user.sendEmailVerification().await()
            auth.signOut()
            Result.success("Verification link resent to ${email.trim()}.")
        } catch (e: Exception) {
            Result.failure(Exception(e.localizedMessage ?: "Failed to resend verification email"))
        }
    }

    override suspend fun forgotPassword(email: String): Result<String> {
        return try {
            auth.sendPasswordResetEmail(email.trim()).await()
            Result.success("Password reset link sent to ${email.trim()}.")
        } catch (e: Exception) {
            Result.failure(Exception(e.localizedMessage ?: "Failed to send reset email"))
        }
    }

    override suspend fun restoreSession(): UserProfile? {
        val currentUser = auth.currentUser
        val stored = sessionStore.read()
        if (currentUser != null && currentUser.isEmailVerified) {
            return UserProfile(
                uid = currentUser.uid,
                email = currentUser.email ?: (stored?.email ?: ""),
                fullName = currentUser.displayName ?: (stored?.fullName ?: "Doctor"),
                role = stored?.role ?: "Admin"
            )
        }
        return null
    }

    override fun getCachedSession(): StoredUserSession? {
        return sessionStore.read()
    }

    override fun logout() {
        auth.signOut()
        sessionStore.clear()
    }
}