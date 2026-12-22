package fr.elradiateur.instants;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Mise à jour depuis l'appli : télécharge le nouvel APK (GitHub) puis ouvre l'installeur d'Android.
 * Android demande toujours de toucher « Installer » : une appli hors Play Store ne peut pas s'installer seule.
 */
@CapacitorPlugin(name = "MiseAJour")
public class MiseAJourPlugin extends Plugin {

    @PluginMethod
    public void installer(PluginCall call) {
        final String adresse = call.getString("url");
        final Context ctx = getContext();
        if (adresse == null) { call.reject("Adresse manquante"); return; }

        // La première fois, Android veut qu'on autorise Instants à installer des applis.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject r = new JSObject();
            r.put("etat", "permission");
            call.resolve(r);
            return;
        }

        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                File dossier = new File(ctx.getCacheDir(), "maj");
                dossier.mkdirs();
                File apk = new File(dossier, "Instants.apk");
                c = (HttpURLConnection) new URL(adresse).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(20000);
                c.setReadTimeout(30000);
                c.connect();
                if (c.getResponseCode() != 200) throw new Exception("Serveur : erreur " + c.getResponseCode());
                long total = c.getContentLengthLong();
                long recu = 0, dernier = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] tampon = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(tampon)) > 0) {
                        out.write(tampon, 0, n);
                        recu += n;
                        if (total > 0 && recu - dernier > 256 * 1024) {
                            dernier = recu;
                            JSObject p = new JSObject();
                            p.put("fraction", (double) recu / total);
                            notifyListeners("progres", p);
                        }
                    }
                }
                if (total > 0 && recu < total) throw new Exception("Téléchargement interrompu");

                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
                JSObject r = new JSObject();
                r.put("etat", "installation");
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Téléchargement impossible");
            } finally {
                if (c != null) c.disconnect();
            }
        }).start();
    }
}
