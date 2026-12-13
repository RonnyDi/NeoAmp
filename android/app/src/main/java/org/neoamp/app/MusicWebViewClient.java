package org.neoamp.app;

import android.content.ContentResolver;
import android.content.UriPermission;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.FileInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Serves the songs of your music folders to the app's page, at https://localhost/_neoamp_music_/<uri>,
 * with byte ranges (so the player can seek, and the tag reader read only what it needs).
 * Only files inside a folder you picked (a persisted folder permission) are served.
 * Being on the page's own address, the songs play through the equalizer.
 */
public class MusicWebViewClient extends BridgeWebViewClient {

    static final String PREFIX = "/_neoamp_music_/";
    private final ContentResolver resolver;

    public MusicWebViewClient(Bridge bridge) {
        super(bridge);
        this.resolver = bridge.getContext().getContentResolver();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getEncodedPath();
        if (path != null && path.startsWith(PREFIX) && "localhost".equals(url.getHost())) {
            return serve(Uri.decode(path.substring(PREFIX.length())), request.getRequestHeaders());
        }
        return super.shouldInterceptRequest(view, request);
    }

    private boolean allowed(String uri) {
        for (UriPermission p : resolver.getPersistedUriPermissions()) {
            if (!p.isReadPermission()) continue;
            String tree = p.getUri().toString();
            if (uri.startsWith(tree + "/document/") || uri.equals(tree)) return true;
        }
        return false;
    }

    private WebResourceResponse serve(String uriString, Map<String, String> reqHeaders) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        if (!uriString.startsWith("content://") || !allowed(uriString)) {
            return new WebResourceResponse("text/plain", null, 403, "Forbidden", h, new java.io.ByteArrayInputStream(new byte[0]));
        }
        try {
            Uri doc = Uri.parse(uriString);
            ParcelFileDescriptor pfd = resolver.openFileDescriptor(doc, "r");
            if (pfd == null) throw new IOException("cannot open");
            long size = pfd.getStatSize();
            FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(pfd);
            String mime = resolver.getType(doc);
            if (mime == null || mime.equals("application/octet-stream")) mime = guessMime(uriString);

            long from = 0, to = size - 1;
            String range = reqHeaders.get("Range");
            if (range == null) range = reqHeaders.get("range");
            boolean partial = false;
            if (range != null && range.startsWith("bytes=") && size > 0) {
                String[] p = range.substring(6).split(",")[0].trim().split("-", -1);
                try {
                    if (p[0].isEmpty()) { from = Math.max(0, size - Long.parseLong(p[1])); }
                    else {
                        from = Long.parseLong(p[0]);
                        if (p.length > 1 && !p[1].isEmpty()) to = Math.min(size - 1, Long.parseLong(p[1]));
                    }
                    partial = true;
                } catch (NumberFormatException ignored) { }
            }
            if (partial && from >= size) {
                in.close();
                h.put("Content-Range", "bytes */" + size);
                return new WebResourceResponse(mime, null, 416, "Range Not Satisfiable", h, new java.io.ByteArrayInputStream(new byte[0]));
            }
            if (from > 0) in.getChannel().position(from);
            long len = to - from + 1;
            h.put("Accept-Ranges", "bytes");
            h.put("Content-Length", String.valueOf(len));
            if (partial) h.put("Content-Range", "bytes " + from + "-" + to + "/" + size);
            return new WebResourceResponse(mime, null, partial ? 206 : 200, partial ? "Partial Content" : "OK", h, new Limited(in, len));
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", null, 404, "Not Found", h, new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    static String guessMime(String uri) {
        String u = Uri.decode(uri);
        int dot = u.lastIndexOf('.');
        String ext = dot >= 0 ? u.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        switch (ext) {
            case "mp3": return "audio/mpeg";
            case "m4a": case "m4b": case "mp4": return "audio/mp4";
            case "aac": return "audio/aac";
            case "flac": return "audio/flac";
            case "ogg": case "oga": return "audio/ogg";
            case "opus": return "audio/opus";
            case "wav": return "audio/wav";
            case "webm": case "weba": return "audio/webm";
            case "jpg": case "jpeg": return "image/jpeg";
            case "png": return "image/png";
            default:
                String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                return m != null ? m : "application/octet-stream";
        }
    }

    /** Reads at most n bytes. */
    static final class Limited extends FilterInputStream {
        private long left;
        Limited(InputStream in, long n) { super(in); left = n; }
        @Override public int read() throws IOException { if (left <= 0) return -1; int b = super.read(); if (b >= 0) left--; return b; }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = super.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }
        @Override public int available() throws IOException { return (int) Math.min(super.available(), left); }
    }
}
