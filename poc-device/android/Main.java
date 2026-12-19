package org.dayglance.pocdevice;

import android.app.Activity;
import android.os.Bundle;
import android.widget.*;
import org.json.*;
public final class Main extends Activity {
    LinearLayout box; TextView state; EditText token,day;
    String entity,conflict;
    Button currentButton,proposedButton;
    void button(String label,String action,String value){
        Button b=new Button(this);b.setText(label);box.addView(b);
        if("choose".equals(action)){
            if("current".equals(value))currentButton=b;else proposedButton=b;
        }
        b.setOnClickListener(v->run(action,value));
    }
    public void onCreate(Bundle b){
        super.onCreate(b);ScrollView scroll=new ScrollView(this);box=new LinearLayout(this);box.setOrientation(1);box.setPadding(24,12,24,12);scroll.addView(box);setContentView(scroll);
        state=new TextView(this);state.setTextIsSelectable(true);box.addView(state);
        token=new EditText(this);token.setSingleLine(true);token.setInputType(129);token.setHint("首次同步输入实验配对码");box.addView(token);button("同步","sync",null);
        day=new EditText(this);day.setSingleLine(true);day.setText("2026-12-18");box.addView(day);
        button("将截止改为所填日期 22:00","due",null);button("标记完成","complete",null);
        button("采用当前截止","choose","current");button("采用另一端提议","choose","proposed");run("show",null);
    }
    void run(String action,String choice){
        String selected="choose".equals(action)?conflict:entity;
        String value="due".equals(action)?day.getText().toString():choice;
        String code=token.getText().toString();for(int i=0;i<box.getChildCount();i++)box.getChildAt(i).setEnabled(false);
        new Thread(()->{
            try(Lab lab=new Lab(this)){
                JSONObject snap=lab.run(action,selected,value,code);
                runOnUiThread(()->{try{render(snap);}catch(Exception e){state.setText(e.toString());}});
            }catch(Exception e){runOnUiThread(()->Toast.makeText(this,e.getMessage(),Toast.LENGTH_LONG).show());}
            finally{runOnUiThread(()->{
                for(int i=0;i<box.getChildCount();i++)box.getChildAt(i).setEnabled(true);
                currentButton.setEnabled(conflict!=null);proposedButton.setEnabled(conflict!=null);
            });}
        }).start();
    }
    void render(JSONObject s)throws Exception{
        String text="设备 "+s.getString("device")+"\n待同步 "+s.getInt("pending");JSONArray items=s.getJSONArray("items");conflict=null;
        if(items.length()>0){
            JSONObject row=items.getJSONObject(0),d=row.getJSONObject("data");entity=row.getString("id");
            text+="\n"+d.getString("title")+"\n截止 "+date(d)+"\n"+("completed".equals(d.getString("status"))?"已完成":"未完成");
            JSONArray src=d.getJSONArray("sources");for(int i=0;i<src.length();i++){JSONObject x=src.getJSONObject(i);text+="\n"+x.getString("name")+" · "+x.getString("excerpt");}
            JSONArray cs=s.getJSONArray("conflicts");for(int i=0;i<cs.length();i++){
                JSONObject c=cs.getJSONObject(i);
                if(c.getBoolean("open")&&entity.equals(c.getString("entity"))){
                    if(c.getBoolean("choicePending"))text+="\n已保存选择，请点“同步”";
                    else{
                        conflict=c.getString("id");
                        text+="\n请选择本次保留的截止时间";
                        currentButton.setText("采用 "+date(c.getJSONObject("current")));
                        proposedButton.setText("采用 "+date(c.getJSONObject("proposed")));
                    }
                    break;
                }
            }
        }
        state.setText(text);
    }
    String date(JSONObject d)throws Exception{
        JSONObject due=d.optJSONObject("due");if(due==null)return "无";
        if(!"minute".equals(due.optString("precision")))return due.optString("value","待核实");
        return java.time.Instant.parse(due.getString("value")).atZone(java.time.ZoneId.of(due.getString("zone"))).toLocalDateTime().toString()+"（"+due.getString("zone")+"）";
    }
}
