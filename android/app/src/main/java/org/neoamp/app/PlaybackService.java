package org.neoamp.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import androidx.core.content.ContextCompat;

/**
 * Keeps NeoAmp playing while it is not on screen: a foreground service with a media notification,
 * a media session (lock screen, headset buttons, Bluetooth, Android Auto's basic controls),
 * audio focus (pauses for calls and other apps) and "headphones unplugged" (pauses).
 * The music itself keeps playing in the app's page; this service only keeps the app awake
 * and passes the buttons on to the page (MediaPlugin).
 */
public class PlaybackService extends Service {

    static PlaybackService instance;
    static Info pending;

    static final String CHANNEL = "playback";
    static final int NOTIFICATION = 1;
    static final String ACT_PLAY = "org.neoamp.app.PLAY", ACT_PAUSE = "org.neoamp.app.PAUSE",
        ACT_NEXT = "org.neoamp.app.NEXT", ACT_PREV = "org.neoamp.app.PREV", ACT_STOP = "org.neoamp.app.STOP";

    static class Info {
        String title = "", artist = "", album = "", art, artKey = "";
        boolean playing;
        double position, duration;
    }

    private MediaSession session;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private PowerManager.WakeLock wakeLock;
    private boolean noisyRegistered, hasFocus, pausedForFocus;
    private Info info = new Info();
    private Bitmap art;
    private String artKey = "";

    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction()) && info.playing) MediaPlugin.emit("pause", 0);
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusListener = change -> {
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                hasFocus = false;
                pausedForFocus = false;
                if (info.playing) MediaPlugin.emit("pause", 0);
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                if (info.playing) {
                    pausedForFocus = true;
                    MediaPlugin.emit("pause", 0);
                }
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                hasFocus = true;
                if (pausedForFocus) {
                    pausedForFocus = false;
                    MediaPlugin.emit("play", 0);
                }
                break;
            default:
                break; // (LOSS_TRANSIENT_CAN_DUCK: Android lowers the sound itself)
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("What NeoAmp is playing, with its buttons");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);

        audioManager = getSystemService(AudioManager.class);
        PowerManager pm = getSystemService(PowerManager.class);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NeoAmp:playback");
        wakeLock.setReferenceCounted(false);

        session = new MediaSession(this, "NeoAmp");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { MediaPlugin.emit("play", 0); }
            @Override public void onPause() { MediaPlugin.emit("pause", 0); }
            @Override public void onSkipToNext() { MediaPlugin.emit("next", 0); }
            @Override public void onSkipToPrevious() { MediaPlugin.emit("prev", 0); }
            @Override public void onStop() { MediaPlugin.emit("stop", 0); }
            @Override public void onSeekTo(long pos) { MediaPlugin.emit("seekto", pos / 1000.0); }
        });
        session.setSessionActivity(openApp());
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent != null ? intent.getAction() : null;
        // first: always in the foreground (Android asks this of a service started for it)
        if (pending != null) {
            Info p = pending;
            pending = null;
            apply(p);
        } else {
            showNotification();
        }
        if (ACT_PLAY.equals(a)) MediaPlugin.emit("play", 0);
        else if (ACT_PAUSE.equals(a)) MediaPlugin.emit("pause", 0);
        else if (ACT_NEXT.equals(a)) MediaPlugin.emit("next", 0);
        else if (ACT_PREV.equals(a)) MediaPlugin.emit("prev", 0);
        else if (ACT_STOP.equals(a)) {
            MediaPlugin.emit("stop", 0);
            end();
        }
        return START_NOT_STICKY;
    }

    /** What plays now (from the page). */
    void apply(Info i) {
        boolean wasPlaying = info.playing;
        info = i;
        if (i.art != null && !i.artKey.equals(artKey)) {
            artKey = i.artKey;
            art = decode(i.art);
        } else if (i.artKey.isEmpty()) {
            artKey = "";
            art = null;
        }

        MediaMetadata.Builder md = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, i.title)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, i.artist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, i.album)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, (long) (i.duration * 1000));
        if (art != null) md.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        session.setMetadata(md.build());

        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP
            | PlaybackState.ACTION_SEEK_TO;
        session.setPlaybackState(new PlaybackState.Builder()
            .setActions(actions)
            .setState(i.playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                (long) (i.position * 1000), i.playing ? 1f : 0f, SystemClock.elapsedRealtime())
            .build());

        if (i.playing && !wasPlaying) startedPlaying();
        else if (!i.playing && wasPlaying) stoppedPlaying();
        showNotification();
    }

    private void startedPlaying() {
        if (!hasFocus) {
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setOnAudioFocusChangeListener(focusListener)
                .setWillPauseWhenDucked(false)
                .build();
            hasFocus = audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        if (!noisyRegistered) {
            ContextCompat.registerReceiver(this, noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_NOT_EXPORTED);
            noisyRegistered = true;
        }
        // (the page must keep running between songs, also with the screen off)
        wakeLock.acquire(6 * 60 * 60 * 1000L);
    }

    private void stoppedPlaying() {
        if (wakeLock.isHeld()) wakeLock.release();
        if (noisyRegistered) {
            try { unregisterReceiver(noisy); } catch (Exception ignored) { }
            noisyRegistered = false;
        }
    }

    private void showNotification() {
        Notification.Builder b = new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_neoamp)
            .setContentTitle(info.title.isEmpty() ? "NeoAmp" : info.title)
            .setContentText(info.artist)
            .setSubText(info.album)
            .setContentIntent(openApp())
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setShowWhen(false)
            .addAction(button(android.R.drawable.ic_media_previous, "Previous", ACT_PREV, 1))
            .addAction(info.playing
                ? button(android.R.drawable.ic_media_pause, "Pause", ACT_PAUSE, 2)
                : button(android.R.drawable.ic_media_play, "Play", ACT_PLAY, 3))
            .addAction(button(android.R.drawable.ic_media_next, "Next", ACT_NEXT, 4))
            .addAction(button(android.R.drawable.ic_menu_close_clear_cancel, "Stop", ACT_STOP, 5))
            .setStyle(new Notification.MediaStyle()
                .setMediaSession(session.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2));
        if (art != null) b.setLargeIcon(art);
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION, n);
        }
    }

    private Notification.Action button(int icon, String label, String act, int code) {
        return new Notification.Action.Builder(Icon.createWithResource(this, icon), label, action(act, code)).build();
    }

    private PendingIntent action(String a, int code) {
        Intent i = new Intent(this, PlaybackService.class).setAction(a);
        return PendingIntent.getService(this, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Bitmap decode(String dataUrl) {
        try {
            int c = dataUrl.indexOf(',');
            byte[] b = Base64.decode(c >= 0 ? dataUrl.substring(c + 1) : dataUrl, Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(b, 0, b.length);
        } catch (Exception e) {
            return null;
        }
    }

    /** Stop: the notification goes away; the next play starts the service again. */
    void end() {
        stoppedPlaying();
        if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
        hasFocus = false;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // the app was swiped away: its page (and the music) is gone, so is the notification
        end();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        stoppedPlaying();
        if (focusRequest != null) audioManager.abandonAudioFocusRequest(focusRequest);
        session.release();
        instance = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
