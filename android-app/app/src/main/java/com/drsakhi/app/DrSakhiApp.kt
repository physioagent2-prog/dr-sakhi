package com.drsakhi.app

import android.app.Application

class DrSakhiApp : Application() {
    val deps: AppDeps by lazy { AppDeps.create(this) }
}
