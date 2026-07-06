package com.jed

import android.os.Bundle
import androidx.core.view.WindowCompat
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.swmansion.rnscreens.fragment.restoration.RNScreensFragmentFactory
import com.zoontek.rnbootsplash.RNBootSplash

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    supportFragmentManager.fragmentFactory = RNScreensFragmentFactory()
    RNBootSplash.init(this, R.style.BootTheme) // ⬅️ initialize the splash screen
    super.onCreate(savedInstanceState)
    // V2_ROADMAP.md: pins dark status-bar icons authoritatively, in code,
    // on top of AppTheme's windowLightStatusBar. `edgeToEdgeEnabled=true`
    // (gradle.properties) makes RN's ReactActivityDelegate call its own
    // edge-to-edge system-bar setup during Activity creation — on Huawei
    // specifically, that appeared to fight both the theme attribute and
    // the JS-side <StatusBar> component around the bootsplash-hide moment
    // (dark -> light -> dark flicker). Setting it here, after
    // super.onCreate() (so it runs after edge-to-edge's own setup) is the
    // authoritative last word regardless of what either of those does.
    WindowCompat.getInsetsController(window, window.decorView).isAppearanceLightStatusBars = true
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "Jed"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
