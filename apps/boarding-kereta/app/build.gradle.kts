plugins {
    id("com.android.application")
}

// Versi aplikasi. versionCode naik otomatis per build GitHub Actions
// supaya APK baru bisa di-install menimpa versi lama (progres tetap tersimpan).
val appVersion = "0.1.0"

android {
    namespace = "id.makebyai.boardingkereta"
    compileSdk = 35

    defaultConfig {
        applicationId = "id.makebyai.boardingkereta"
        minSdk = 26
        targetSdk = 35
        versionCode = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1)
        versionName = appVersion
    }

    // Keystore tetap di repo: semua build ditandatangani kunci yang sama,
    // jadi update APK tidak perlu uninstall dulu.
    signingConfigs {
        getByName("debug") {
            storeFile = file("boarding-kereta-debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    // Game HTML5 di folder ../web dibundel sebagai asset APK
    sourceSets["main"].assets.srcDirs("../web")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
