package org.neoamp.app;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * The song an internet radio station plays now: its ICY "StreamTitle".
 * Asks the station for its stream with "Icy-MetaData: 1", skips to the first metadata block,
 * reads the title and hangs up (a few kB per question). Plain sockets, because old Shoutcast
 * servers answer "ICY 200 OK", which Android's HTTP client refuses.
 */
final class StreamTitle {

    private StreamTitle() {}

    static String read(String address) throws IOException {
        String url = address;
        for (int hop = 0; hop < 5; hop++) {
            URL u = new URL(url);
            boolean tls = "https".equalsIgnoreCase(u.getProtocol());
            String host = u.getHost();
            int port = u.getPort() > 0 ? u.getPort() : (tls ? 443 : 80);
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(host, port), 8000);
                s.setSoTimeout(8000);
                if (tls) {
                    SSLSocket ssl = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(s, host, port, true);
                    ssl.startHandshake();
                    if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.getSession())) throw new IOException("certificate does not match " + host);
                    s = ssl;
                }
                String path = u.getFile().isEmpty() ? "/" : u.getFile();
                String hostHeader = u.getPort() > 0 ? host + ":" + port : host;
                OutputStream out = s.getOutputStream();
                out.write(("GET " + path + " HTTP/1.0\r\nHost: " + hostHeader + "\r\nIcy-MetaData: 1\r\nUser-Agent: NeoAmp/1.0\r\nAccept: */*\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
                InputStream in = new BufferedInputStream(s.getInputStream());

                String status = line(in);
                if (status == null) throw new IOException("no answer");
                String[] st = status.split(" ");
                int code = st.length > 1 ? parseInt(st[1], 0) : 0;
                int metaint = 0;
                String location = null;
                for (String h; (h = line(in)) != null && !h.isEmpty(); ) {
                    int c = h.indexOf(':');
                    if (c < 0) continue;
                    String k = h.substring(0, c).trim().toLowerCase(Locale.ROOT), v = h.substring(c + 1).trim();
                    if (k.equals("icy-metaint")) metaint = parseInt(v, 0);
                    else if (k.equals("location")) location = v;
                }
                if (code >= 300 && code < 400 && location != null) {
                    url = new URL(u, location).toString();
                    continue;
                }
                if (code >= 400) throw new IOException("HTTP " + code);
                if (metaint <= 0) return "";   // (this station doesn't send titles)

                // up to three metadata blocks: some stations send an empty one first
                for (int block = 0; block < 3; block++) {
                    skip(in, metaint);
                    int len = in.read();
                    if (len < 0) return "";
                    len *= 16;
                    if (len == 0) continue;
                    byte[] meta = new byte[len];
                    int got = 0;
                    while (got < len) {
                        int n = in.read(meta, got, len - got);
                        if (n < 0) break;
                        got += n;
                    }
                    String text = decode(meta, got);
                    int a = text.indexOf("StreamTitle='");
                    if (a < 0) return "";
                    a += 13;
                    int b = text.indexOf("';", a);
                    if (b < 0) b = text.lastIndexOf('\'');
                    return (b > a ? text.substring(a, b) : "").trim();
                }
                return "";
            } finally {
                try { s.close(); } catch (IOException ignored) { }
            }
        }
        throw new IOException("too many redirects");
    }

    private static int parseInt(String s, int d) {
        try { return Integer.parseInt(s.trim()); } catch (Exception e) { return d; }
    }

    private static void skip(InputStream in, int n) throws IOException {
        byte[] buf = new byte[8192];
        while (n > 0) {
            int r = in.read(buf, 0, Math.min(buf.length, n));
            if (r < 0) throw new IOException("stream ended");
            n -= r;
        }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) >= 0) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 8192) break;
        }
        if (c < 0 && b.size() == 0) return null;
        return b.toString("ISO-8859-1");
    }

    // UTF-8 when the bytes are valid UTF-8, else Latin-1 (older stations)
    private static String decode(byte[] b, int len) {
        try {
            return StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(b, 0, len)).toString().replace("\0", "");
        } catch (CharacterCodingException e) {
            return new String(b, 0, len, StandardCharsets.ISO_8859_1).replace("\0", "");
        }
    }
}
