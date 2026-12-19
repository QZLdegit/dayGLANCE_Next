"""Build an isolated test APK using installed Android SDK 34 and JDK 17."""
import os
import subprocess
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent
out = root / 'build'
out.mkdir(exist_ok=True)
sdk = Path(os.environ.get('ANDROID_HOME') or os.environ.get('ANDROID_SDK_ROOT') or 'C:/Android/Sdk')
jar = sdk / 'platforms/android-34/android.jar'
tools = sdk / 'build-tools/34.0.0'
classes = out / 'classes'
classes.mkdir(exist_ok=True)


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


run('javac', '-encoding', 'UTF-8', '--release', '8', '-classpath', jar,
    '-d', classes, *root.glob('*.java'))
run('jar', 'cf', out / 'classes.jar', '-C', classes, '.')
run(tools / 'd8.bat', '--lib', jar, '--min-api', '26', '--output', out, out / 'classes.jar')
run(tools / 'aapt2.exe', 'link', '-o', out / 'base.apk', '-I', jar, '--manifest', root / 'AndroidManifest.xml')
with zipfile.ZipFile(out / 'base.apk', 'a') as apk:
    apk.write(out / 'classes.dex', 'classes.dex')
run(tools / 'zipalign.exe', '-f', '4', out / 'base.apk', out / 'aligned.apk')
key = root / 'private/lab.keystore'
key.parent.mkdir(exist_ok=True)
if not key.exists():
    run('keytool', '-genkeypair', '-alias', 'lab', '-keyalg', 'RSA', '-keysize', '2048',
        '-validity', '3650', '-dname', 'CN=Local Experiment', '-keystore', key,
        '-storepass', 'android', '-keypass', 'android')
run(tools / 'apksigner.bat', 'sign', '--ks', key, '--ks-pass', 'pass:android',
    '--out', out / 'dayglance-lab.apk', out / 'aligned.apk')
run(tools / 'apksigner.bat', 'verify', out / 'dayglance-lab.apk')
