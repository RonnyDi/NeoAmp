package org.neoamp.app;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The link between the page and PlaybackService.
 * The page tells what plays (update) and the service sends back what the user pressed in the
 * notification, on the lock screen, on a headset or in the car ("action" events).
 */
@CapacitorPlugin(name = "NeoAmpMedia")
public class MediaPlugin extends Plugin {

    static MediaPlugin instance;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    @Override
    public void load() {
        instance = this;
    }

    static void emit(String action, double position) {
        MAIN.post(() -> {
            if (instance == null) return;
            JSObject o = new JSObject();
            o.put("action", action);
            o.put("position", position);
            instance.notifyListeners("action", o, true);
        });
    }

    @PluginMethod
    public void update(PluginCall call) {
        final PlaybackService.Info info = new PlaybackService.Info();
        info.title = call.getString("title", "");
        info.artist = call.getString("artist", "");
        info.album = call.getString("album", "");
        info.playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        info.position = call.getDouble("position", 0.0);
        info.duration = call.getDouble("duration", 0.0);
        info.art = call.getString("art", null);
        info.artKey = call.getString("artKey", "");
        MAIN.post(() -> {
            PlaybackService s = PlaybackService.instance;
            if (s != null) {
                s.apply(info);
            } else if (info.playing) {
                // started while the app is on screen (the user pressed play)
                PlaybackService.pending = info;
                try {
                    ContextCompat.startForegroundService(getContext(), new Intent(getContext(), PlaybackService.class));
                } catch (Exception e) {
                    android.util.Log.w("NeoAmp", "could not start the playback service", e);
                }
            }
        });
        call.resolve();
    }

    /** The song an internet radio station plays now (empty when it doesn't say). */
    @PluginMethod
    public void streamTitle(PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(() -> {
            try {
                JSObject o = new JSObject();
                o.put("title", StreamTitle.read(url));
                call.resolve(o);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        }, "NeoAmp-StreamTitle").start();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        MAIN.post(() -> {
            if (PlaybackService.instance != null) PlaybackService.instance.end();
        });
        call.resolve();
    }
}
