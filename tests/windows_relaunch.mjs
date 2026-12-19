// Exercise the packaged app in its own empty profile. No real credentials or WebDAV.
import {createRequire} from 'node:module';
import {mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

const {_electron}=createRequire(import.meta.url)(process.argv[2]);
const executablePath=resolve(process.argv[3]);
const profile=mkdtempSync(join(tmpdir(),'dayglance-relaunch-'));
const args=['--user-data-dir='+profile];
const env={...process.env};
delete env.ELECTRON_RUN_AS_NODE;
const client=await _electron.launch({executablePath,args,env,timeout:18000});
try {
  const page=await client.firstWindow();
  await page.locator('footer').waitFor({timeout:8000});
  assert.equal(await client.evaluate(({app})=>app.getPath('userData')),profile);
  const state=()=>client.evaluate(({BrowserWindow})=>{
    const [w]=BrowserWindow.getAllWindows();
    return [w.isVisible(),w.isMinimized(),BrowserWindow.getAllWindows().length];
  });
  for (const mode of ['hide','minimize','visible']){
    await client.evaluate(({BrowserWindow},mode)=>{
      const [w]=BrowserWindow.getAllWindows();
      if(mode==='hide')w.hide();
      if(mode==='minimize')w.minimize();
    },mode);
    await wait(350);
    const before=await state();
    if(mode==='hide')assert.equal(before[0],false);
    if(mode==='minimize')assert.equal(before[1],true);
    const child=spawn(executablePath,args,{env,stdio:'ignore'});
    await once(child,'exit',{signal:AbortSignal.timeout(10000)});
    await wait(450);
    assert.deepEqual(await state(),[true,false,1],mode);
    console.log('PASS',mode,'-> single visible window');
  }
}finally{await client.close();}
