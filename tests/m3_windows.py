"""M3 packaged Electron E2E with synthetic images and local mock vision API. No external model."""
import os,sys,json,time,tempfile,subprocess,sqlite3,threading
from pathlib import Path
from http.server import HTTPServer,BaseHTTPRequestHandler
from PIL import Image
from playwright.sync_api import sync_playwright,expect
exe=Path(sys.argv[1]).resolve();out=Path('evidence/m5/inbox55');out.mkdir(parents=True,exist_ok=True)
profile=Path(tempfile.mkdtemp(prefix='dayglance-m3-ui-'));requests=[]
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  payload=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  assert self.path=='/v1/chat/completions'
  content=payload['messages'][0]['content'];count=sum(c['type']=='image_url' for c in content)
  requests.append({'images':count,'model':payload['model']})
  if content[0]['text'].startswith('请简短描述'): result='蓝色方块（合成测试响应）'
  elif len(requests)==2:
   assert 'messageTime' in content[0]['text']
   result=json.dumps({'items':[{'title':'物理测验','kind':'event','messageTime':'星期三 16:39','timeText':'下周','start':None,'end':None,'sources':[{'input':1,'excerpt':'下周测验，请准备'}]}]},ensure_ascii=False)
  else:
   result=json.dumps({'items':[
    {'title':'识别作业','kind':'task','startDate':'2026-12-07','importance':'important','timeText':'下周五提交','basis':'合成来源','due':{'precision':'date','value':'2026-12-11','zone':'Asia/Shanghai'},'sources':[{'input':1,'excerpt':'下周五提交作业','name':'未经证明群聊','nameEvidence':''},{'input':min(2,count),'excerpt':'作业需要实验记录','name':'测试课程群','nameEvidence':'测试课程群'}]},
    {'title':'识别会议','kind':'event','startDate':'2026-12-11','start':'2026-12-11T01:00:00Z','end':None if count==1 else '2026-12-11T02:00:00Z','sources':[{'input':min(2,count),'excerpt':'12月11日上午9点至10点会议'}]}
   ]},ensure_ascii=False)
  body=json.dumps({'choices':[{'message':{'content':result}}]},ensure_ascii=False).encode()
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(body)
server=HTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
env=dict(os.environ);env.pop('ELECTRON_RUN_AS_NODE',None)
for n in (1,2):Image.new('RGB',(160,100),(50*n,80,100)).save(profile/('input'+str(n)+'.png'))
def click(p,n):p.get_by_role('button',name=n,exact=True).click()
def launch(pw):
 port=profile/'DevToolsActivePort';port.unlink(missing_ok=True)
 proc=subprocess.Popen([str(exe),'--user-data-dir='+str(profile),'--remote-debugging-port=0','--remote-debugging-address=127.0.0.1'],env=env)
 for _ in range(120):
  if proc.poll() is not None:raise RuntimeError('early exit')
  if port.exists():break
  time.sleep(.25)
 browser=pw.chromium.connect_over_cdp('http://127.0.0.1:'+port.read_text().splitlines()[0])
 p=browser.contexts[0].pages[0];p.set_default_timeout(15000);return proc,browser,p
def rows():
 db=sqlite3.connect(list(profile.rglob('dayglance.sqlite'))[0])
 values=[json.loads(x[0]) for x in db.execute('select view from records')];db.close();return values
with sync_playwright() as pw:
 proc,browser,p=launch(pw)
 try:
  p.get_by_role('navigation').get_by_role('button',name='设置',exact=True).click()
  p.get_by_label('API Base URL').fill('http://127.0.0.1:'+str(server.server_port)+'/v1')
  p.get_by_label('模型名称').fill('synthetic-vision')
  p.get_by_label('API Key',exact=True).fill('synthetic-not-a-secret')
  click(p,'保存模型配置');expect(p.get_by_text('已保存配置',exact=True)).to_be_visible()
  assert 'synthetic-not-a-secret' not in (profile/'ai-config.json').read_text()
  assert (p.evaluate("window.desktop.ai('config')"))['hasKey']
  click(p,'测试图片连接');expect(p.get_by_text('视觉消息请求成功',exact=False)).to_be_visible()
  p.get_by_role('navigation').get_by_role('button',name='收件箱',exact=True).click()
  p.get_by_label('截图',exact=True).set_input_files(profile/'input1.png')
  click(p,'联合识别')
  expect(p.locator('.time-hint strong')).to_contain_text('星期三 16:39 · 推算发送日')
  expect(p.locator('.time-hint strong')).to_contain_text(' 至 ')
  expect(p.locator('.review')).to_contain_text('按待办保存')
  assert rows()==[]
  p.screenshot(path=str(out/'qq-week.png'))
  click(p,'丢弃全部')
  print('PASS QQ separator -> week range, no fake exam clock or database write')
  for event in ['paste','drop']:
   p.locator('.inbox').evaluate('''(el,kind)=>{
      const data=new DataTransfer(),canvas=document.createElement('canvas');
      canvas.width=600;canvas.height=360;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#edf4ff';ctx.fillRect(0,0,600,360);
      ctx.fillStyle='#254979';ctx.font='bold 30px sans-serif';ctx.fillText('课程通知 · 合成测试',40,70);
      ctx.font='24px sans-serif';ctx.fillText('请在下周五提交作业，并附实验记录。',40,150);
      ctx.fillText('12 月 11 日 上午 9 点至 10 点开会。',40,205);
      const raw=atob(canvas.toDataURL().split(',')[1]);
      data.items.add(new File([Uint8Array.from(raw,c=>c.charCodeAt(0))],kind+'.png',{type:'image/png'}));
      el.dispatchEvent(kind==='paste'?new ClipboardEvent(kind,{clipboardData:data,bubbles:true}):new DragEvent(kind,{dataTransfer:data,bubbles:true}));
   }''',event)
   expect(p.locator('.thumbs img')).to_have_count(1 if event=='paste' else 2)
  p.locator('.thumbs img').first.click()
  expect(p.locator('dialog.enlarge')).to_be_visible()
  click(p,'关闭预览')
  click(p,'移除图片 2')
  p.get_by_label('截图',exact=True).set_input_files(profile/'input2.png')
  p.get_by_label('消息参考日期（已确认时填写）').fill('2026-12-07');click(p,'联合识别')
  expect(p.get_by_role('button',name='确认并保存所选事项')).to_be_visible()
  assert rows()==[]
  expect(p.locator('.review > strong').first).to_have_text('2026-12-18')
  p.screenshot(path=str(out/'m3-candidates.png'))
  p.get_by_role('button',name='修改候选',exact=True).first.click()
  p.get_by_label('标题',exact=True).fill('人工确认作业')
  p.get_by_text('编辑来源',exact=True).click()
  p.get_by_label('来源归属 1',exact=True).fill('人工核实的群聊')
  click(p,'更新候选')
  p.get_by_role('checkbox',name='识别会议',exact=True).uncheck()
  click(p,'确认并保存所选事项')
  expect(p.get_by_text('已保存 1 项到正式本地数据库',exact=True)).to_be_visible()
  assert len(rows())==1
  task=rows()[0];assert task['title']=='人工确认作业' and task['due']['value']=='2026-12-18'
  assert task['sources'][0]['name']=='人工核实的群聊' and len(task['sources'])==2
  click(p,'丢弃全部');assert len(rows())==1
  p.get_by_label('截图',exact=True).set_input_files(profile/'input1.png')
  click(p,'联合识别');expect(p.get_by_role('button',name='确认并保存所选事项')).to_be_visible()
  click(p,'确认并保存所选事项')
  expect(p.get_by_text('请补充结束时间',exact=True)).to_be_visible()
  assert len(rows())==1
  click(p,'结束设为开始后 1 小时')
  click(p,'更新候选')
  click(p,'确认并保存所选事项');expect(p.get_by_text('已保存 2 项到正式本地数据库',exact=True)).to_be_visible()
  assert len(rows())==3 and any(x['kind']=='event' for x in rows())
  p.close();proc.wait(timeout=20)
  proc,browser,p=launch(pw)
  p.get_by_role('navigation').get_by_role('button',name='历史',exact=True).click()
  expect(p.get_by_role('button',name='人工确认作业',exact=False)).to_be_visible()
  assert len(rows())==3
  p.screenshot(path=str(out/'m3-saved.png'))
  p.emulate_media(reduced_motion='no-preference')
  p.evaluate('''()=>{window.exits=0;document.addEventListener('animationend',e=>{if(e.animationName==='sheet-out')window.exits++})}''')
  for method in ('escape','mask','button'):
   p.get_by_role('button',name='识别会议',exact=False).first.click()
   expect(p.locator('dialog .when')).to_be_visible()
   p.wait_for_timeout(300)
   if method=='escape':
    p.screenshot(path=str(out/'sheet.png'))
    p.keyboard.press('Escape')
   elif method=='mask':p.mouse.click(180,300)
   else:click(p,'关闭')
   expect(p.locator('dialog')).to_have_count(0)
  assert p.evaluate('window.exits')==3
  print('PASS missing end time repair, no partial writes, three animated sheet exits')
  p.close();proc.wait(timeout=20)
 finally:
  if proc.poll() is None:proc.terminate();proc.wait(timeout=15)
  server.shutdown();server.server_close()
(out/'result.json').write_text(json.dumps({'mode':'actual Electron + synthetic local vision service, NOT external model acceptance','executable':str(exe),'profile':str(profile),'requests':requests,'passed':['encrypted key not returned','image connection request','two image joint recognition','no database write before confirmation','week offset correction','edit source and title','partial confirmation and discard','single image multiple items and confirm all','SQLite restart persistence']},ensure_ascii=False,indent=2),encoding='utf-8')
print('M3 UI flow passed; external model NOT tested')
