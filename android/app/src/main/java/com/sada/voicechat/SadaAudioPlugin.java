package com.sada.voicechat;

import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SadaBackgroundAudio")
public class SadaAudioPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), SadaAudioForegroundService.class);
            intent.putExtra(
                SadaAudioForegroundService.EXTRA_MICROPHONE,
                Boolean.TRUE.equals(call.getBoolean("microphone", false))
            );
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(getContext(), intent);
            } else {
                getContext().startService(intent);
            }
            call.resolve(new JSObject());
        } catch (SecurityException error) {
            call.reject("يجب السماح بإذن المايكروفون قبل تشغيل صوت الغرفة في الخلفية.", error);
        } catch (Exception error) {
            call.reject("تعذّر تشغيل خدمة صوت الغرفة في الخلفية.", error);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), SadaAudioForegroundService.class));
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("تعذّر إيقاف خدمة صوت الغرفة في الخلفية.", error);
        }
    }
}
