package org.dayglance.pocdevice;

import android.app.Instrumentation;
import android.os.Bundle;
public final class Probe extends Instrumentation {
    private Bundle args;
    public void onCreate(Bundle b){super.onCreate(b);args=b;start();}
    public void onStart(){
        Bundle output=new Bundle();
        try(Lab lab=new Lab(getTargetContext())){
            output.putString("json",lab.run(args.getString("action","show"),args.getString("entity"),
                args.getString("value"),args.getString("token")).toString());finish(-1,output);
        }catch(Exception e){output.putString("error",e.toString());finish(0,output);}
    }
}
