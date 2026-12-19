"""Exercise the installed app, only while its activity is in front."""
import subprocess as sp,sys,time,re,xml.etree.ElementTree as ET
from pathlib import Path
APP='org.dayglance.nextapp'
out=Path('evidence/m5')
out.mkdir(parents=True,exist_ok=True)
def adb(*a):return sp.check_output(['adb',*a],timeout=15)
def active():
    if not re.search(r'mCurrentFocus=.*org.dayglance.nextapp/',adb('shell','dumpsys','window').decode(errors='ignore')):
        raise RuntimeError('App is not foreground')
def nodes():
    data=adb('exec-out','uiautomator','dump','/dev/tty')
    tree=ET.fromstring(data[data.index(b'<?xml'):data.index(b'</hierarchy>')+12])
    return [n.attrib for n in tree.iter('node') if n.get('package')==APP]
def step(arg):
    time.sleep(.5)
    if arg=='sample':
        for n in ET.fromstring((lambda data:data[data.index(b'<?xml'):data.index(b'</hierarchy>')+12])(adb('exec-out','uiautomator','dump','/dev/tty'))).iter('node'):
            if 'documentsui' in n.get('package','') and 'M5-week-1216' in n.get('text',''):
                x,y,x1,y1=map(int,re.findall(r'[0-9]+',n.get('bounds')))
                adb('shell','input','tap',str((x+x1)//2),str((y+y1)//2))
                time.sleep(1)
                return
        raise RuntimeError('Sample not visible in file picker')
    active()
    if arg.startswith('#'):
        (out/('android-'+arg[1:]+'.png')).write_bytes(adb('exec-out','screencap','-p'))
    elif arg=='back':adb('shell','input','keyevent','4')
    elif arg=='restart':
        adb('shell','am','force-stop',APP)
        adb('shell','am','start','-W','-n',APP+'/.Main')
        time.sleep(2.5)
    elif arg.startswith(':'):adb('shell','input','text',arg[1:])
    elif arg.startswith('tap,'):adb('shell','input','tap',*arg.split(',')[1:])
    elif arg.startswith('swipe,'):adb('shell','input','swipe',*arg.split(',')[1:])
    else:
        ns=nodes()
        if arg=='?':
            for n in ns:
                if n['clickable']=='true' or n['class'].endswith('EditText'):
                    name=n['text'] or n['content-desc']
                    if n['password']=='true' or n['class'].endswith('EditText') or len(name)>14 and 'M5' not in name:name='…'
                    print(n['class'].split('.')[-1],name,n['bounds'])
            return
        for n in ns:
            name=n['text'] or n['content-desc']
            if (arg.startswith('!') and arg[1:] in name) or (arg=='field' and n['class'].endswith('EditText')) or (name==arg or name.strip()==arg):
                if not arg.startswith('!'):
                    x,y,x1,y1=map(int,re.findall(r'[0-9]+',n['bounds']))
                    adb('shell','input','tap',str((x+x1)//2),str((y+y1)//2))
                return
        raise RuntimeError('missing '+arg)
for arg in sys.argv[1:]:
    step(arg)
    print('OK',arg,flush=True)
