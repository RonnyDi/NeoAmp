package org.neoamp.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Music folders: pick a folder on the phone (Android's own folder picker; NeoAmp keeps the right
 * to read it), and list the music in it and its subfolders. The songs are played from where they
 * are (MusicWebViewClient), nothing is copied.
 */
@CapacitorPlugin(name = "NeoAmpFolders")
public class FoldersPlugin extends Plugin {

    private static final Pattern AUDIO = Pattern.compile(".*\\.(mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav|webm|weba)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern COVER = Pattern.compile("^(cover|folder|front|album|albumart)\\.(jpe?g|png)$", Pattern.CASE_INSENSITIVE);

    @PluginMethod
    public void pick(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, i, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject o = new JSObject();
            o.put("cancelled", true);
            call.resolve(o);
            return;
        }
        Uri tree = data.getData();
        ContentResolver cr = getContext().getContentResolver();
        try {
            cr.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException e) {
            call.reject("No permission to read this folder");
            return;
        }
        String name = tree.getLastPathSegment();
        try (Cursor c = cr.query(DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)),
                new String[] { DocumentsContract.Document.COLUMN_DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) { }
        JSObject o = new JSObject();
        o.put("tree", tree.toString());
        o.put("name", name);
        call.resolve(o);
    }

    @PluginMethod
    public void scan(PluginCall call) {
        final String treeStr = call.getString("tree", "");
        new Thread(() -> {
            try {
                Uri tree = Uri.parse(treeStr);
                JSArray files = new JSArray();
                JSObject covers = new JSObject();
                walk(getContext().getContentResolver(), tree, DocumentsContract.getTreeDocumentId(tree), "", 0, files, covers);
                JSObject o = new JSObject();
                o.put("files", files);
                o.put("covers", covers);
                call.resolve(o);
            } catch (Exception e) {
                call.reject("Could not read the folder: " + e.getMessage());
            }
        }, "NeoAmp-scan").start();
    }

    private void walk(ContentResolver cr, Uri tree, String docId, String path, int depth, JSArray files, JSObject covers) {
        if (depth > 15) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        };
        try (Cursor c = cr.query(children, cols, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                String id = c.getString(0), name = c.getString(1), mime = c.getString(2);
                if (name == null || name.startsWith(".")) continue;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walk(cr, tree, id, path.isEmpty() ? name : path + "/" + name, depth + 1, files, covers);
                } else if (AUDIO.matcher(name).matches() || (mime != null && mime.startsWith("audio/") && !name.toLowerCase(Locale.ROOT).endsWith(".m3u"))) {
                    JSObject f = new JSObject();
                    f.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    f.put("name", name);
                    f.put("path", path);
                    f.put("size", c.isNull(3) ? 0 : c.getLong(3));
                    f.put("modified", c.isNull(4) ? 0 : c.getLong(4));
                    files.put(f);
                } else if (COVER.matcher(name).matches() && !covers.has(path)) {
                    covers.put(path, DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                }
            }
        }
    }

    @PluginMethod
    public void forget(PluginCall call) {
        try {
            getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(call.getString("tree", "")), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) { }
        call.resolve();
    }
}
