package org.dayglance.pocdevice;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.*;
import java.util.UUID;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

final class Lab implements AutoCloseable {
    final SQLiteDatabase db;
    static String uuid(){ return UUID.randomUUID().toString(); }
    Lab(Context context) {
        db=context.openOrCreateDatabase("experiment.sqlite",0,null);
        db.execSQL("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,rev INTEGER,body TEXT)");
        db.execSQL("CREATE TABLE IF NOT EXISTS queue(n INTEGER PRIMARY KEY,entity TEXT,body TEXT)");
        db.execSQL("CREATE TABLE IF NOT EXISTS conflicts(id TEXT PRIMARY KEY,body TEXT)");
        db.execSQL("INSERT OR IGNORE INTO meta VALUES('device',?)",new Object[]{uuid()});
        db.execSQL("INSERT OR IGNORE INTO meta VALUES('cursor','0')");
    }
    String scalar(String sql,String...args){
        try(Cursor c=db.rawQuery(sql,args)){ return c.moveToFirst()?c.getString(0):null; }
    }
    String meta(String key){return scalar("SELECT v FROM meta WHERE k=?",key);}
    void set(String key,String val){db.execSQL("INSERT OR REPLACE INTO meta VALUES(?,?)",new Object[]{key,val});}
    JSONObject view(String id) throws Exception {
        String raw=scalar("SELECT body FROM items WHERE id=?",id);
        if(raw==null)throw new IllegalArgumentException("请先同步所选任务");
        JSONObject data=new JSONObject(raw);
        try(Cursor c=db.rawQuery("SELECT body FROM queue WHERE entity=? ORDER BY n",new String[]{id})){
            while(c.moveToNext()){
                JSONObject patch=new JSONObject(c.getString(0)).getJSONObject("patch");
                for(java.util.Iterator<String> it=patch.keys();it.hasNext();){String k=it.next();data.put(k,patch.get(k));}
            }
        }
        return data;
    }
    boolean queuedChoice(String id) throws Exception {
        try(Cursor c=db.rawQuery("SELECT body FROM queue",null)){
            while(c.moveToNext())if(id.equals(new JSONObject(c.getString(0)).optString("resolve")))return true;
        }
        return false;
    }
    JSONObject snapshot() throws Exception {
        JSONArray items=new JSONArray(), conflicts=new JSONArray();
        try(Cursor c=db.rawQuery("SELECT id FROM items ORDER BY rowid DESC",null)){
            while(c.moveToNext()){String id=c.getString(0);items.put(new JSONObject().put("id",id).put("data",view(id)));}
        }
        try(Cursor c=db.rawQuery("SELECT body FROM conflicts",null)){
            while(c.moveToNext()){
                JSONObject conflict=new JSONObject(c.getString(0));
                conflict.put("choicePending",conflict.getBoolean("open") && queuedChoice(conflict.getString("id")));
                conflicts.put(conflict);
            }
        }
        return new JSONObject().put("device",meta("device")).put("cursor",Long.parseLong(meta("cursor")))
            .put("pending",Integer.parseInt(scalar("SELECT count(*) FROM queue"))).put("items",items).put("conflicts",conflicts);
    }
    void edit(String id,JSONObject patch,String resolve) throws Exception {
        db.beginTransaction();
        try{
            if(resolve!=null && queuedChoice(resolve))throw new IllegalStateException("已保存选择，请点同步");
            JSONObject before=view(id);
            if(before.getBoolean("deleted"))throw new IllegalStateException("任务已删除");
            String parent=scalar("SELECT body FROM queue WHERE entity=? ORDER BY n DESC LIMIT 1",id);
            JSONObject op=new JSONObject().put("id",uuid()).put("entity",id).put("device",meta("device"))
                .put("base",Long.parseLong(scalar("SELECT rev FROM items WHERE id=?",id)))
                .put("parent",parent==null?JSONObject.NULL:new JSONObject(parent).getString("id")).put("before",before)
                .put("patch",patch).put("resolve",resolve==null?JSONObject.NULL:resolve).put("clientTime",java.time.Instant.now().toString());
            db.execSQL("INSERT INTO queue(entity,body) VALUES(?,?)",new Object[]{id,op.toString()});
            db.setTransactionSuccessful();
        }finally{db.endTransaction();}
    }
    String request(String path,String body) throws Exception {
        HttpURLConnection conn=(HttpURLConnection)new URL("http://127.0.0.1:47185"+path).openConnection();
        try{
            conn.setInstanceFollowRedirects(false); conn.setConnectTimeout(5000);conn.setReadTimeout(10000);
            String token=meta("token");if(token==null)throw new IllegalStateException("请填写实验配对码");
            conn.setRequestProperty("Authorization",token);
            if(body!=null){conn.setRequestMethod("POST");conn.setDoOutput(true);try(OutputStream out=conn.getOutputStream()){out.write(body.getBytes(StandardCharsets.UTF_8));}}
            if(conn.getResponseCode()!=200)throw new IOException("同步返回 "+conn.getResponseCode());
            try(BufferedReader reader=new BufferedReader(new InputStreamReader(conn.getInputStream(),StandardCharsets.UTF_8))){
                StringBuilder s=new StringBuilder();String line;while((line=reader.readLine())!=null)s.append(line);return s.toString();}
        }finally{conn.disconnect();}
    }
    void pull() throws Exception {
        while(true){
            JSONArray page=new JSONArray(request("/changes?after="+meta("cursor"),null));
            if(page.length()==0)return;
            db.beginTransaction();
            try{
                for(int i=0;i<page.length();i++){
                    JSONObject row=page.getJSONObject(i), ev=row.getJSONObject("event");
                    if(ev.has("conflict")){
                        JSONObject c=ev.getJSONObject("conflict");
                        db.execSQL("INSERT OR REPLACE INTO conflicts VALUES(?,?)",new Object[]{c.getString("id"),c.toString()});
                    }else db.execSQL("INSERT OR REPLACE INTO items VALUES(?,?,?)",new Object[]{row.getString("entity"),ev.getLong("rev"),ev.getJSONObject("data").toString()});
                    set("cursor",row.getString("seq"));
                }
                db.setTransactionSuccessful();
            }finally{db.endTransaction();}
        }
    }
    JSONObject run(String action,String entity,String value,String token) throws Exception {
        if("sync".equals(action)){
            if(token!=null && !token.isEmpty())set("token",token);
            String body;
            while((body=scalar("SELECT body FROM queue ORDER BY n LIMIT 1"))!=null){
                request("/ops",body);pull();
                db.execSQL("DELETE FROM queue WHERE body=?",new Object[]{body});
            }
            pull();
        }else if("due".equals(action)){
            String day=java.time.LocalDate.parse(value).toString();
            edit(entity,new JSONObject().put("due",new JSONObject().put("precision","minute").put("value",day+"T14:00:00Z").put("zone","Asia/Shanghai")),null);
        }else if("complete".equals(action)){
            edit(entity,new JSONObject().put("status","completed"),null);
        }else if("choose".equals(action)){
            if(!"proposed".equals(value)&&!"current".equals(value))throw new IllegalArgumentException("选择无效");
            String raw=scalar("SELECT body FROM conflicts WHERE id=?",entity);
            if(raw==null)throw new IllegalStateException("冲突不存在");
            JSONObject c=new JSONObject(raw);
            String reason=c.getString("reason");
            if(!c.getBoolean("open")||!(reason.startsWith("same field")||reason.equals("stale resolution")))throw new IllegalStateException("此实验仅处理截止时间冲突");
            edit(c.getString("entity"),new JSONObject().put("due",c.getJSONObject(value).get("due")),entity);
        }else if(!"show".equals(action))throw new IllegalArgumentException("未知操作");
        return snapshot();
    }
    public void close(){db.close();}
}
