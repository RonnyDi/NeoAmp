package org.neoamp.app;

import android.os.Build;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // NeoAmp's own plugin: background playback and the media notification
        registerPlugin(MediaPlugin.class);
        // music folders on the phone
        registerPlugin(FoldersPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // serves the songs of your music folders to the page (with seeking)
        getBridge().setWebViewClient(new MusicWebViewClient(getBridge()));
        // keep the page (and so the music) running at full priority while the app is not on screen
        try {
            WebView wv = getBridge().getWebView();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
        } catch (Exception ignored) {
        }
    }
}
