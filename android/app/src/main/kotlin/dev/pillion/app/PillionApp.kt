package dev.pillion.app

import android.app.Application
import dev.pillion.app.agent.AgentClient
import dev.pillion.app.agent.Settings

class PillionApp : Application() {
    /** One per process: the service and the screens share it. */
    lateinit var controller: Controller
        private set

    override fun onCreate() {
        super.onCreate()
        controller = Controller(this, Settings(this), AgentClient())
    }
}
