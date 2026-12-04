package com.mojahid.familychat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Custom native plugin (battery-optimization exemption for
        // closed-app notifications). Capacitor's own plugins (App,
        // LocalNotifications, PushNotifications) register automatically.
        registerPlugin(BatteryPlugin.class);
    }
}
