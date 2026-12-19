"""Run from the project on Windows with one USB-authorized phone and installed lab clients."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request

root = Path(__file__).resolve().parent
installed = Path(os.environ.get('DAYGLANCE_LAB_INSTALL', root / 'windows/dist/verified')) / 'poc-device/windows/cli.mjs'
lab = root / 'lab.mjs'
env = dict(os.environ, DAYGLANCE_LAB_DATA=str(root / 'data/windows'))
env.pop('DAYGLANCE_LAB_URL', None)
env.pop('DAYGLANCE_LAB_PORT', None)
env.pop('DAYGLANCE_LAB_DIR', None)


def cmd(*args):
    result = subprocess.run(list(map(str, args)), capture_output=True, encoding='utf-8',
                            errors='replace', env=env, timeout=40)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip() or 'Command failed')
    return result.stdout.strip()


def windows(*args):
    # Use exactly the installed payload that dayglance.cmd launches.
    return json.loads(cmd('node', installed, *args))


def adb(*args):
    return cmd('adb', '-d', *args)


def phone(action='show', **extras):
    args = ['shell', 'am', 'instrument', '-w', '-e', 'action', action]
    for key, value in extras.items():
        args.extend(['-e', key, value])
    response = adb(*args, 'org.dayglance.pocdevice/.Probe')
    for line in response.splitlines():
        if line.startswith('INSTRUMENTATION_RESULT: json='):
            return json.loads(line.partition('json=')[2])
    raise RuntimeError(response)


def item(state, entity):
    return next(row['data'] for row in state['items'] if row['id'] == entity)


def serve():
    process = subprocess.Popen(['node', str(lab), 'serve'], env=env)
    try:
        for retry in range(50):
            if process.poll() is not None:
                raise RuntimeError('Test service failed to start')
            try:
                urllib.request.urlopen('http://127.0.0.1:47185/changes?after=0', timeout=.4).close()
            except urllib.error.HTTPError as error:
                if error.code == 401 and process.poll() is None:
                    return process
            except OSError:
                pass
            time.sleep(.1)
        raise RuntimeError('Test service timed out')
    except BaseException:
        stop(process)
        raise


def stop(service):
    if service is not None and service.poll() is None:
        service.terminate()
        service.wait(10)


def main():
    service = None
    mapped = False
    try:
        if 'tcp:47185' in adb('reverse', '--list'):
            raise RuntimeError('Lab port already mapped on device')
        service = serve()
        adb('reverse', '--no-rebind', 'tcp:47185', 'tcp:47185')
        mapped = True
        win = windows('device')['device']
        android = phone()['device']
        assert win != android
        env['DAYGLANCE_LAB_TOKEN'] = cmd('node', lab, 'pair', win)
        token = cmd('node', lab, 'pair', android)
        entity = windows('create')['id']
        initial = windows('show', entity)
        assert len(windows('queue')) >= 1
        windows('sync')
        assert item(phone('sync', token=token), entity) == initial
        print('PASS installed clients share ID, content and sources', flush=True)
        stop(service)
        service = None
        windows('due', entity, '2026-12-17')
        phone('due', entity=entity, value='2026-12-18')
        adb('shell', 'am', 'force-stop', 'org.dayglance.pocdevice')
        offline = phone()
        assert offline['pending'] >= 1 and item(offline, entity)['due']['value'] == '2026-12-18T14:00:00Z'
        assert windows('show', entity)['due']['value'] == '2026-12-17T14:00:00Z'
        assert any(op['entity'] == entity for op in windows('queue'))
        print('PASS independent offline writes and restart (Android force-stop)', flush=True)
        service = serve()
        windows('sync')
        recovered = phone('sync')
        conflict = next(c for c in recovered['conflicts'] if c['entity'] == entity and c['open'])
        assert conflict['current']['due']['value'] == '2026-12-17T14:00:00Z'
        assert conflict['proposed']['due']['value'] == '2026-12-18T14:00:00Z'
        assert conflict['original']['due'] == initial['due']
        print('PASS conflict retained original and both dates', flush=True)
        if '--review' in sys.argv:
            launch = adb('shell','am','start','-W','-n','org.dayglance.pocdevice/.Main')
            assert 'Status: ok' in launch, launch
            input('On the phone choose either deadline, tap Sync, then press Enter here: ')
        elif '--repeat-choice' in sys.argv:
            first = phone('choose', entity=conflict['id'], value='current')
            assert first['pending'] == 1
            assert next(c for c in first['conflicts'] if c['id']==conflict['id'])['choicePending']
            adb('shell', 'am', 'force-stop', 'org.dayglance.pocdevice')
            try:
                phone('choose', entity=conflict['id'], value='proposed')
            except RuntimeError as error:
                assert '已保存选择' in str(error), error
            else:
                raise AssertionError('Second choice should be blocked until sync')
            assert phone()['pending'] == 1
            phone('sync')
            assert sum(c['entity']==entity for c in phone()['conflicts']) == 1
            print('PASS repeated decision blocked after restart; no extra conflict', flush=True)
        else:
            phone('choose', entity=conflict['id'], value='proposed')
            phone('sync')
        windows('sync')
        final = windows('show', entity)
        assert final == item(phone(), entity)
        accepted = ['2026-12-18T14:00:00Z']
        if '--repeat-choice' in sys.argv:
            accepted = ['2026-12-17T14:00:00Z']
        if '--review' in sys.argv:
            accepted.append('2026-12-17T14:00:00Z')
        assert final['due']['value'] in accepted and final['sources'] == initial['sources']
        assert phone()['pending'] == 0 and not windows('queue')
        assert not any(c['entity']==entity and c['open'] for c in windows('conflicts'))
        print('PASS resolution converged; source excerpt retained; queues empty', flush=True)
        launch = adb('shell','am','start','-W','-n','org.dayglance.pocdevice/.Main')
        assert 'Status: ok' in launch, launch
        print('PASS Android activity started', flush=True)
    finally:
        stop(service)
        if mapped:
            adb('reverse','--remove','tcp:47185')


if __name__ == '__main__':
    main()
