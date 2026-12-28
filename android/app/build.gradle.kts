plugins {
    id("com.android.application")
}

android {
    namespace = "dev.pillion.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "dev.pillion.app"
        minSdk = 31
        targetSdk = 36
        versionCode = 2
        versionName = "0.2-probe"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(project(":core"))
}
