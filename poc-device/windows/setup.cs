using System;
using System.IO;
using System.Reflection;

internal static class Setup
{
    static int Main(string[] args)
    {
        string staging = null;
        try
        {
            if (args.Length > 1) throw new ArgumentException("Usage: dayGLANCE-lab-setup.exe [new install directory]");
            string path = args.Length == 1 ? args[0] : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "dayGLANCE-next", "LabWindows", "v1");
            string target = Path.GetFullPath(path);
            if (Directory.Exists(target) || File.Exists(target)) throw new IOException("Choose a new installation directory.");
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            staging = target + ".staging-" + Guid.NewGuid().ToString("N");
            Directory.CreateDirectory(staging);
            string[] files = { "poc/client.mjs", "poc/model.mjs", "poc-device/windows/cli.mjs", "dayglance.cmd" };
            foreach (string relative in files)
            {
                string destination = Path.Combine(staging, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(Path.GetFileName(relative)))
                using (FileStream output = new FileStream(destination, FileMode.CreateNew))
                {
                    if (input == null) throw new IOException("Missing installation payload.");
                    input.CopyTo(output);
                }
            }
            Directory.Move(staging, target);
            staging = null;
            Console.WriteLine(Path.Combine(target, "dayglance.cmd"));
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
        finally
        {
            if (staging != null && Directory.Exists(staging)) Directory.Delete(staging, true);
        }
    }
}
