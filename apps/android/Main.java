package org.dayglance.nextapp;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.util.ArrayList;
import java.util.List;
import android.os.Bundle;
import android.content.res.Configuration;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.view.View;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;

public final class Main extends Activity {
    private WebView web;
    private SQLiteDatabase db;
    private JSONObject schema;
    private final ExecutorService network=Executors.newSingleThreadExecutor();
    private static final String ORIGIN="https://appassets.androidplatform.net/";
    private String read(InputStream input) throws IOException {
        try (BufferedReader reader=new BufferedReader(new InputStreamReader(input,StandardCharsets.UTF_8))) {
            StringBuilder text=new StringBuilder();
            String line;
            while((line=reader.readLine())!=null) text.append(line).append('\n');
            return text.toString();
        }
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web=new WebView(this);
        // System bars retain their native insets. Keep the content inside the safe frame.
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.getSettings().setTextZoom(Math.round(getResources().getConfiguration().fontScale*100));
        web.setWebChromeClient(new WebChromeClient());
        if((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0)
            WebView.setWebContentsDebuggingEnabled(true);
        receive(getIntent());
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request){
                String url=request.getUrl().toString();
                String file=url.startsWith(ORIGIN)?url.substring(ORIGIN.length()):"";
                String type=file.equals("index.html")?"text/html":file.equals("app.js")?"text/javascript":file.equals("app.css")?"text/css":null;
                if(type!=null) try{return new WebResourceResponse(type,"UTF-8",getAssets().open(file));}catch(IOException ignored){}
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,null);
            }
        });
        web.addJavascriptInterface(new Bridge(),"androidHost");
        web.loadUrl(ORIGIN+"index.html");
    }
    private void open() throws Exception {
        if(db!=null)return;
        schema=new JSONObject(read(getAssets().open("schema.json")));
        SQLiteDatabase opened=openOrCreateDatabase("dayglance.sqlite",0,null);
        try{
            opened.setForeignKeyConstraintsEnabled(true);
            opened.enableWriteAheadLogging();
            opened.execSQL("PRAGMA synchronous=FULL");
            int version=opened.getVersion();
            if(version>schema.getInt("version"))throw new IllegalStateException("需要新版客户端");
            JSONArray migrations=schema.getJSONArray("migrations");
            for(int i=version;i<migrations.length();i++){
                opened.beginTransaction();
                try{
                    JSONArray statements=migrations.getJSONArray(i);
                    for(int j=0;j<statements.length();j++)opened.execSQL(statements.getString(j));
                    opened.setVersion(i+1);
                    opened.setTransactionSuccessful();
                }finally{opened.endTransaction();}
            }
            db=opened;
        }catch(Exception e){opened.close();throw e;}
    }
    private volatile List<Uri> photos=new ArrayList<>();
    private volatile HttpURLConnection modelCall;
    private String waitingId,exportText;
    private boolean ready;
    private void receive(Intent intent){
        String action=intent.getAction();
        if(!Intent.ACTION_SEND.equals(action)&&!Intent.ACTION_SEND_MULTIPLE.equals(action))return;
        ArrayList<Uri> images=new ArrayList<>();
        if(Intent.ACTION_SEND.equals(action)){
            Uri uri=intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if(uri!=null)images.add(uri);
        }else{
            ArrayList<Uri> all=intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if(all!=null)images.addAll(all);
        }
        if(!images.isEmpty()){
            photos=images;
            if(ready)web.evaluateJavascript("window.sharedImages?.()",null);
        }
        setIntent(new Intent(this,Main.class));
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);receive(intent);}
    private void reply(String id,JSONObject object){
        String script="window.syncReply("+JSONObject.quote(id)+","+JSONObject.quote(object.toString())+")";
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript(script,null);});
    }
    private void failure(String id,String message){
        try{reply(id,new JSONObject().put("error",message));}catch(JSONException ignored){}
    }
    private void picker(String id,String action,JSONObject payload){
        int code=action.equals("photos")?10:action.equals("savePack")?11:12;
        waitingId=id;
        Intent intent=new Intent(code==11?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(code==10?"image/*":code==11?"application/octet-stream":"*/*");
        if(code==10)intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
        if(code==11){
            exportText=payload.optString("text");
            intent.putExtra(Intent.EXTRA_TITLE,"dayGLANCE-"+System.currentTimeMillis()+".dgsync");
        }
        try{startActivityForResult(intent,code);}catch(ActivityNotFoundException e){failure(id,"系统文件选择器不可用");}
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        final String id=waitingId,text=exportText;
        waitingId=null;exportText=null;
        if(id==null)return;
        network.submit(()->{
            try{
                JSONObject out=new JSONObject();
                if(result!=RESULT_OK||data==null)out.put("canceled",true);
                else if(code==10){
                    ArrayList<Uri> selected=new ArrayList<>();
                    ClipData clip=data.getClipData();
                    if(clip!=null)for(int i=0;i<clip.getItemCount();i++)selected.add(clip.getItemAt(i).getUri());
                    else if(data.getData()!=null)selected.add(data.getData());
                    if(selected.size()>8){failure(id,"每批最多 8 张图片");return;}
                    photos=selected;out.put("count",selected.size());
                }else if(code==11){
                    try(OutputStream stream=getContentResolver().openOutputStream(data.getData(),"wt")){
                        stream.write(text.getBytes(StandardCharsets.UTF_8));
                    }
                }else out.put("text",read(getContentResolver().openInputStream(data.getData())));
                reply(id,out);
            }catch(Exception e){failure(id,"文件读写失败，请重新选择");}
        });
    }
    private SecretKey deviceKey() throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        String alias="dayglance.model";
        if(store.containsAlias(alias))return (SecretKey)store.getKey(alias,null);
        KeyGenerator generator=KeyGenerator.getInstance("AES","AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private String crypt(String value,boolean encrypt)throws Exception{
        if(value.isEmpty())return "";
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        if(encrypt){
            cipher.init(Cipher.ENCRYPT_MODE,deviceKey());
            return Base64.encodeToString(cipher.getIV(),2)+"."+Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)),2);
        }
        int split=value.indexOf('.');
        cipher.init(Cipher.DECRYPT_MODE,deviceKey(),new GCMParameterSpec(128,Base64.decode(value.substring(0,split),2)));
        return new String(cipher.doFinal(Base64.decode(value.substring(split+1),2)),StandardCharsets.UTF_8);
    }
    private String image(Uri uri)throws Exception{
        if(!"content".equals(uri.getScheme()))throw new IOException();
        String mime=getContentResolver().getType(uri);
        if(mime==null||!mime.matches("image/(png|jpeg|webp)"))throw new IOException();
        try(InputStream input=getContentResolver().openInputStream(uri)){
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            byte[] bytes=new byte[16384];
            int n;
            while((n=input.read(bytes))!=-1){
                if(buffer.size()+n>10485760)throw new IOException();
                buffer.write(bytes,0,n);
            }
            return "data:"+mime+";base64,"+Base64.encodeToString(buffer.toByteArray(),Base64.NO_WRAP);
        }
    }
    private URL secure(String value)throws Exception{
        URL url=new URL(value);
        if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||url.getHost().isEmpty())throw new IOException();
        return url;
    }
    private String basic(String token){return "Basic "+Base64.encodeToString(("dayglance:"+token).getBytes(StandardCharsets.UTF_8),Base64.NO_WRAP);}
    private String call(URL url,String token,String body,boolean ai)throws Exception{
        HttpURLConnection c=(HttpURLConnection)url.openConnection();
        if(ai)modelCall=c;
        try{
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(10000);c.setReadTimeout(ai?90000:20000);
            if(!token.isEmpty())c.setRequestProperty("Authorization",ai?"Bearer "+token:basic(token));
            if(body!=null){
                c.setRequestProperty("Content-Type",ai?"application/json":"application/octet-stream");
                c.setRequestMethod(ai?"POST":"PUT");c.setDoOutput(true);
                try(OutputStream out=c.getOutputStream()){out.write(body.getBytes(StandardCharsets.UTF_8));}
            }
            int http=c.getResponseCode();
            if(!ai&&body!=null&&(http==201||http==204))return "";
            if(http!=200)throw new IOException("HTTP "+http);
            return read(c.getInputStream());
        }finally{c.disconnect();if(ai)modelCall=null;}
    }
    public static final class Reminder extends BroadcastReceiver {
        private static final String CHANNEL="schedule";
        private static PendingIntent pending(Context ctx,int i,String title){
            Intent alarm=new Intent(ctx,Reminder.class).putExtra("title",title).putExtra("id",i);
            return PendingIntent.getBroadcast(ctx,i,alarm,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        }
        static void schedule(Context ctx,JSONArray rows)throws JSONException{
            AlarmManager alarms=ctx.getSystemService(AlarmManager.class);
            SharedPreferences pref=ctx.getSharedPreferences(CHANNEL,MODE_PRIVATE);
            int count=pref.getInt("count",0);
            for(int i=0;i<count;i++)alarms.cancel(pending(ctx,i,""));
            pref.edit().putString("alarms",rows.toString()).putInt("count",rows.length()).apply();
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                long at=row.getLong("at");
                if(at>System.currentTimeMillis())alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at,pending(ctx,i,row.getString("title")));
            }
        }
        @Override public void onReceive(Context ctx,Intent intent){
            if(Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())){
                try{schedule(ctx,new JSONArray(ctx.getSharedPreferences(CHANNEL,MODE_PRIVATE).getString("alarms","[]")));}
                catch(JSONException ignored){}
                return;
            }
            NotificationManager manager=ctx.getSystemService(NotificationManager.class);
            if(!manager.areNotificationsEnabled())return;
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"日程提醒",NotificationManager.IMPORTANCE_DEFAULT));
            PendingIntent open=PendingIntent.getActivity(ctx,0,new Intent(ctx,Main.class),PendingIntent.FLAG_IMMUTABLE);
            manager.notify(intent.getIntExtra("id",0),new Notification.Builder(ctx,CHANNEL)
                .setSmallIcon(android.R.drawable.ic_popup_reminder).setContentTitle("dayGLANCE Next")
                .setContentText(intent.getStringExtra("title")).setAutoCancel(true).setContentIntent(open).build());
        }
    }
    private String permissionRequest;
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==42&&permissionRequest!=null){
            if(grants.length>0&&grants[0]==0)reply(permissionRequest,new JSONObject());
            else failure(permissionRequest,"未获得系统通知权限");
            permissionRequest=null;
        }
    }
    private JSONObject handle(String action,JSONObject p)throws Exception{
        JSONObject out=new JSONObject();
        if(action.equals("enableNotifications")){
            if(!getSystemService(NotificationManager.class).areNotificationsEnabled())return out.put("error","需要在系统设置中允许通知");
            return out;
        }
        if(action.equals("reminders")){
            Reminder.schedule(this,p.getJSONArray("alarms"));
            return out;
        }
        SharedPreferences dav=getSharedPreferences("webdav",MODE_PRIVATE);
        if(action.equals("removePhoto")){
            List<Uri> updated=new ArrayList<>(photos);
            updated.remove(p.getInt("index"));
            photos=updated;
            return out;
        }
        if(action.equals("previewPhotos")){
            JSONArray previews=new JSONArray();
            for(Uri uri:photos){
                android.graphics.BitmapFactory.Options opts=new android.graphics.BitmapFactory.Options();
                opts.inJustDecodeBounds=true;
                try(InputStream in=getContentResolver().openInputStream(uri)){android.graphics.BitmapFactory.decodeStream(in,null,opts);}
                opts.inSampleSize=1;
                while(Math.max(opts.outWidth,opts.outHeight)/opts.inSampleSize>1600)opts.inSampleSize*=2;
                opts.inJustDecodeBounds=false;
                try(InputStream in=getContentResolver().openInputStream(uri)){
                    android.graphics.Bitmap bitmap=android.graphics.BitmapFactory.decodeStream(in,null,opts);
                    if(bitmap==null)throw new IOException();
                    ByteArrayOutputStream b=new ByteArrayOutputStream();
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,88,b);
                    bitmap.recycle();
                    previews.put("data:image/jpeg;base64,"+Base64.encodeToString(b.toByteArray(),Base64.NO_WRAP));
                }
            }
            return out.put("images",previews);
        }
        if(action.equals("syncSeed")){
            String password=crypt(dav.getString("password",""),false);
            if(password.isEmpty())return out.put("error","请先验证 WebDAV 登录");
            javax.crypto.Mac mac=javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(password.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            return out.put("key",Base64.encodeToString(mac.doFinal("dayGLANCE Next/dav/v1".getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP));
        }
        if(action.equals("autoKey"))return out.put("key",crypt(dav.getString("autoKey",""),false));
        if(action.equals("setAutoKey")){
            String key=p.optString("key");
            if(key.isEmpty())dav.edit().remove("autoKey").apply();
            else dav.edit().putString("autoKey",crypt(key,true)).apply();
            return out;
        }
        if(action.equals("davStatus"))return out.put("saved",dav.contains("password"));
        if(action.equals("forgetDav")){
            dav.edit().remove("password").remove("autoKey").apply();
            return out.put("saved",false);
        }
        if(action.equals("sendPack")||action.equals("receivePack")||action.equals("saveDav")||action.equals("readSlot")){
            boolean sending=action.equals("sendPack");
            String token=p.optString("token");
            if(token.isEmpty())token=crypt(dav.getString("password",""),false);
            if(token.isEmpty())return out.put("error","请先填写 WebDAV 密码");
            if(token.equals(p.optString("passphrase")))return out.put("error","同步口令和 WebDAV 密码必须不同");
            URL url=secure("https://webdav.example.invalid/glance/"+(sending||(action.equals("readSlot")&&p.optBoolean("own"))?"dayglance-next-android-v1.dgsync":"dayglance-next-win-v1.dgsync"));
            if(action.equals("saveDav")){
                HttpURLConnection conn=(HttpURLConnection)url.openConnection();
                try{
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(10000);conn.setReadTimeout(10000);
                    conn.setRequestMethod("HEAD");
                    conn.setRequestProperty("Authorization",basic(token));
                    int status=conn.getResponseCode();
                    if(status!=200&&status!=404)throw new IOException("HTTP "+status);
                    if(!p.optString("token").isEmpty())dav.edit().putString("password",crypt(token,true)).apply();
                    return out.put("saved",true).put("empty",status==404);
                }finally{conn.disconnect();}
            }
            try{return out.put("text",call(url,token,sending?p.getString("text"):null,false));}
            catch(IOException ex){
                if(action.equals("readSlot")&&"HTTP 404".equals(ex.getMessage()))return out.put("empty",true);
                throw ex;
            }
        }
        SharedPreferences prefs=getSharedPreferences("model",MODE_PRIVATE);
        String base=prefs.getString("base",""),model=prefs.getString("model",""),key=prefs.getString("key","");
        if(action.equals("config"))return out.put("base",base).put("model",model).put("hasKey",!key.isEmpty());
        if(action.equals("save")){
            String target=p.getString("base").trim().replaceAll("/+$","");
            secure(target);
            if(p.getString("model").trim().isEmpty())throw new IOException();
            String secret=p.optString("key");
            if(!secret.isEmpty())key=crypt(secret,true);
            else if(!base.equals(target))key="";
            prefs.edit().putString("base",target).putString("model",p.getString("model")).putString("key",key).apply();
            return out;
        }
        if(action.equals("shared")){
            if(photos.size()>8){photos=new ArrayList<>();return out.put("error","每批最多 8 张图片，请重新分享");}
            return out.put("count",photos.size());
        }
        if(!action.equals("test")&&!action.equals("recognize"))throw new IOException();
        if(base.isEmpty())return out.put("error","请先在我的页面配置视觉模型");
        boolean test=action.equals("test");
        List<Uri> selected=photos;
        if(!test)photos=new ArrayList<>();
        if(!test&&(selected.isEmpty()||selected.size()>8))return out.put("error","请选择 1–8 张截图");
        JSONArray parts=new JSONArray().put(new JSONObject().put("type","text").put("text",test?"请简短描述这张测试图片。":p.getString("prompt")));
        for(int i=0;i<(test?1:selected.size());i++){
            String data=test?"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAfElEQVR4nNXOQREAMAjAsK7+PTMRPLhGQR4MZRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncRIncV4Htj5QhwF/4nP9ugAAAABJRU5ErkJggg==":image(selected.get(i));
            parts.put(new JSONObject().put("type","image_url").put("image_url",new JSONObject().put("url",data)));
        }
        JSONObject user=new JSONObject().put("role","user").put("content",parts);
        JSONObject req=new JSONObject();
        if("api.deepseek.com".equals(secure(base).getHost())&&model.equals("deepseek-flash"))req.put("thinking",new JSONObject().put("type","disabled"));
        String body=req.put("model",model).put("messages",new JSONArray().put(user)).put("temperature",0).toString();
        JSONObject response=new JSONObject(call(secure(base+"/chat/completions"),crypt(key,false),body,true));
        String content=response.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content");
        return test?out.put("message","视觉请求成功，请核对模型回答："+content):out.put("content",content);
    }
    public final class Bridge {
        @JavascriptInterface public void request(String id,String action,String json){
            if(action.equals("ready")){
                runOnUiThread(()->{ready=true;if(!photos.isEmpty())web.evaluateJavascript("window.sharedImages?.()",null);});
                return;
            }
            if(!id.matches("[a-f0-9-]{36}"))return;
            if(action.equals("enableNotifications")&&android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0){
                runOnUiThread(()->{
                    permissionRequest=id;
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},42);
                });
                return;
            }
            if(action.equals("cancel")){
                photos=new ArrayList<>();
                HttpURLConnection c=modelCall;
                if(c!=null)c.disconnect();
                reply(id,new JSONObject());return;
            }
            network.submit(()->{
                try{
                    JSONObject payload=new JSONObject(json);
                    if(action.equals("photos")||action.equals("savePack")||action.equals("openPack")){
                        runOnUiThread(()->picker(id,action,payload));return;
                    }
                    reply(id,handle(action,payload));
                }catch(Exception e){
                    String msg=e.getMessage();
                    if(action.equals("sendPack")||action.equals("receivePack")||action.equals("saveDav")||action.equals("readSlot")){
                        failure(id,"HTTP 401".equals(msg)?"WebDAV 密码不正确":"HTTP 404".equals(msg)?"电脑尚未发送同步包":"云端交换失败，请检查网络或服务状态");
                        return;
                    }
                    failure(id,msg!=null&&msg.matches("HTTP [0-9]+")?"服务返回 "+msg:"请求失败，请检查 HTTPS 地址、模型、凭据及图片格式（PNG/JPEG/WebP，单张最多 10 MB）");
                }
            });
        }

        @JavascriptInterface public synchronized String storage(String action,String key,String json) {
            try{
                open();
                JSONArray args=new JSONArray(json),rows=new JSONArray();
                if(action.equals("query")){
                    String[] bindings=new String[args.length()];
                    for(int i=0;i<args.length();i++)bindings[i]=args.getString(i);
                    try(Cursor c=db.rawQuery(schema.getJSONObject("queries").getString(key),bindings)){
                        while(c.moveToNext()){
                            JSONObject row=new JSONObject();
                            for(int i=0;i<c.getColumnCount();i++){
                                Object value=c.isNull(i)?JSONObject.NULL:(c.getType(i)==Cursor.FIELD_TYPE_INTEGER?Long.valueOf(c.getLong(i)):c.getString(i));
                                row.put(c.getColumnName(i),value);
                            }
                            rows.put(row);
                        }
                    }
                }else if(action.equals("batch")){
                    db.beginTransaction();
                    try{
                        for(int i=0;i<args.length();i++){
                            JSONArray command=args.getJSONArray(i);
                            Object[] bindings=new Object[command.length()-1];
                            for(int j=1;j<command.length();j++)bindings[j-1]=command.isNull(j)?null:command.get(j);
                            db.execSQL(schema.getJSONObject("writes").getString(command.getString(0)),bindings);
                        }
                        db.setTransactionSuccessful();
                    }finally{db.endTransaction();}
                }else throw new IllegalArgumentException("未知数据操作");
                return new JSONObject().put("value",rows).toString();
            }catch(Exception e){return "{\"error\":\"本地数据库操作失败，请检查可用空间或应用版本\"}";}
        }
        @JavascriptInterface public boolean systemDark(){
            return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES;
        }
        @JavascriptInterface public void theme(boolean dark){runOnUiThread(()->{
            getWindow().setStatusBarColor(dark?0xff17191d:0xfff6f7f9);
            getWindow().setNavigationBarColor(dark?0xff1c1f24:0xffffffff);
            getWindow().getDecorView().setSystemUiVisibility(dark?0:(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
        });}
        @JavascriptInterface public void exchange(String id,String path,String body,String token){
            if(!id.matches("[a-f0-9-]{36}"))return;
            network.submit(()->{
                String result;
                try{
                    if(!(path.equals("/ops")&&!body.isEmpty() || path.matches("/changes\\?after=[0-9]+")&&body.isEmpty()))throw new IOException("同步路径无效");
                    HttpURLConnection conn=(HttpURLConnection)new URL("http://127.0.0.1:47286"+path).openConnection();
                    try{
                        conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(6000);conn.setReadTimeout(7000);
                        conn.setRequestProperty("Authorization",token);
                        if(!body.isEmpty()){
                            conn.setRequestMethod("POST");conn.setDoOutput(true);
                            try(OutputStream out=conn.getOutputStream()){out.write(body.getBytes(StandardCharsets.UTF_8));}
                        }
                        int status=conn.getResponseCode();
                        if(status!=200)throw new IOException("同步服务返回 "+status);
                        result=read(conn.getInputStream());
                    }finally{conn.disconnect();}
                }catch(Exception e){result="{\"error\":"+JSONObject.quote(e.getMessage()==null?"连接失败":e.getMessage())+"}";}
                final String script="window.syncReply("+JSONObject.quote(id)+","+JSONObject.quote(result)+")";
                runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript(script,null);});
            });
        }
    }
    @Override protected void onResume(){
        super.onResume();
        if(web!=null)web.evaluateJavascript("window.dispatchEvent(new Event('dayresume'))",null);
    }
    @Override public void onConfigurationChanged(Configuration configuration){
        super.onConfigurationChanged(configuration);
        web.getSettings().setTextZoom(Math.round(configuration.fontScale*100));
        web.evaluateJavascript("window.dispatchEvent(new Event('systemtheme'))",null);
    }
    @Override public void onBackPressed(){web.evaluateJavascript("window.goBack && window.goBack()",value->{if(!"true".equals(value))super.onBackPressed();});}
    @Override protected void onDestroy(){
        network.shutdownNow();web.removeJavascriptInterface("androidHost");web.destroy();
        if(db!=null)db.close();
        super.onDestroy();
    }
}
