package com.sixteenpython.chessbud;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AndroidVoicePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
