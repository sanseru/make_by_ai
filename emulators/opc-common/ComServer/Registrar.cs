using System;
using System.IO;
using Microsoft.Win32;

namespace OpcClassic.Common.ComServer
{
    /// <summary>
    /// Writes/removes the registry entries of an out-of-process (LocalServer32) COM server, in both the
    /// 32-bit and 64-bit registry views, so 32-bit clients (Matrikon OPC Explorer, OPCEnum x86) and 64-bit
    /// clients both find the ProgID, the CLSID and the OPC component categories. Requires Administrator.
    /// </summary>
    public static class Registrar
    {
        public static void Register(ServerInfo info, string exePath)
        {
            var clsid = info.Clsid.ToString("B").ToUpperInvariant();
            var exeName = Path.GetFileName(exePath);
            foreach (var view in Views())
            {
                using (var hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
                using (var classes = hklm.CreateSubKey(@"SOFTWARE\Classes"))
                {
                    using (var k = classes.CreateSubKey(info.ProgId))
                    {
                        k.SetValue("", info.Description);
                        using (var c = k.CreateSubKey("CLSID")) c.SetValue("", clsid);
                        // Marks the ProgID as an OPC server for old browsers that scan HKCR.
                        using (var o = k.CreateSubKey("OPC")) o.SetValue("", info.Description);
                    }
                    if (!string.IsNullOrEmpty(info.VersionIndependentProgId))
                    {
                        using (var k = classes.CreateSubKey(info.VersionIndependentProgId))
                        {
                            k.SetValue("", info.Description);
                            using (var c = k.CreateSubKey("CLSID")) c.SetValue("", clsid);
                            using (var c = k.CreateSubKey("CurVer")) c.SetValue("", info.ProgId);
                        }
                    }
                    using (var k = classes.CreateSubKey(@"CLSID\" + clsid))
                    {
                        k.SetValue("", info.Description);
                        k.SetValue("AppID", clsid);
                        using (var s = k.CreateSubKey("LocalServer32")) s.SetValue("", "\"" + exePath + "\"");
                        using (var s = k.CreateSubKey("ProgID")) s.SetValue("", info.ProgId);
                        if (!string.IsNullOrEmpty(info.VersionIndependentProgId))
                            using (var s = k.CreateSubKey("VersionIndependentProgID")) s.SetValue("", info.VersionIndependentProgId);
                        foreach (var cat in info.Categories)
                            k.CreateSubKey(@"Implemented Categories\" + cat.Key.ToString("B").ToUpperInvariant())?.Dispose();
                    }
                    using (var k = classes.CreateSubKey(@"AppID\" + clsid))
                    {
                        k.SetValue("", info.Description);
                    }
                    using (var k = classes.CreateSubKey(@"AppID\" + exeName))
                    {
                        k.SetValue("AppID", clsid);
                    }
                    foreach (var cat in info.Categories)
                    {
                        using (var k = classes.CreateSubKey(@"Component Categories\" + cat.Key.ToString("B").ToUpperInvariant()))
                        {
                            if (k.GetValue("409") == null) k.SetValue("409", cat.Value);
                        }
                    }
                }
            }
        }

        public static void Unregister(ServerInfo info, string exePath)
        {
            var clsid = info.Clsid.ToString("B").ToUpperInvariant();
            var exeName = Path.GetFileName(exePath);
            foreach (var view in Views())
            {
                using (var hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
                using (var classes = hklm.OpenSubKey(@"SOFTWARE\Classes", true))
                {
                    if (classes == null) continue;
                    classes.DeleteSubKeyTree(info.ProgId, false);
                    if (!string.IsNullOrEmpty(info.VersionIndependentProgId))
                        classes.DeleteSubKeyTree(info.VersionIndependentProgId, false);
                    classes.DeleteSubKeyTree(@"CLSID\" + clsid, false);
                    classes.DeleteSubKeyTree(@"AppID\" + clsid, false);
                    // Only remove the exe AppID mapping if it still points to us.
                    using (var k = classes.OpenSubKey(@"AppID\" + exeName))
                    {
                        if (k != null && string.Equals(k.GetValue("AppID") as string, clsid, StringComparison.OrdinalIgnoreCase))
                        {
                            k.Close();
                            classes.DeleteSubKeyTree(@"AppID\" + exeName, false);
                        }
                    }
                }
            }
        }

        public static bool IsRegistered(ServerInfo info)
        {
            using (var hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry32))
            using (var k = hklm.OpenSubKey(@"SOFTWARE\Classes\CLSID\" + info.Clsid.ToString("B") + @"\LocalServer32"))
                return k != null;
        }

        private static RegistryView[] Views() =>
            Environment.Is64BitOperatingSystem
                ? new[] { RegistryView.Registry64, RegistryView.Registry32 }
                : new[] { RegistryView.Registry32 };
    }
}
