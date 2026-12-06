package com.movebetter.physio.di

import android.content.Context
import com.movebetter.physio.data.repository.AuthGateway
import com.movebetter.physio.data.repository.MoveBetterAuthRepository
import com.movebetter.physio.data.storage.SessionStore

object ServiceLocator {
    @Volatile
    private var repo: AuthGateway? = null

    fun repository(context: Context): AuthGateway {
        return repo ?: synchronized(this) {
            repo ?: MoveBetterAuthRepository(
                sessionStore = SessionStore(context.applicationContext)
            ).also { repo = it }
        }
    }
}