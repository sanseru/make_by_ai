using System;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;

namespace OpcClassic.Common.ComServer
{
    /// <summary>
    /// Runs an out-of-process COM server (LocalServer32): handles /regserver and /unregserver, sets
    /// process-wide DCOM security, registers the class factory and keeps the process alive.
    /// </summary>
    public static class ComServerHost
    {
        public sealed class Options
        {
            public ServerInfo Info;
            public Func<TagDatabase, object> CreateServer;
            /// <summary>Called on exit so servers can send IOPCShutdown to connected clients.</summary>
            public Action<string> BroadcastShutdown;
            /// <summary>One-line status shown periodically in the console.</summary>
            public Func<string> Status;
        }

        public static int Run(string[] args, Options o)
        {
            var exe = Process.GetCurrentProcess().MainModule.FileName;
            bool Has(params string[] names) => args.Any(a => names.Any(n => string.Equals(a.TrimStart('-', '/'), n, StringComparison.OrdinalIgnoreCase)));
            string Value(string name)
            {
                for (var i = 0; i < args.Length - 1; i++)
                    if (string.Equals(args[i].TrimStart('-', '/'), name, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
                return null;
            }

            if (Has("?", "h", "help"))
            {
                Console.WriteLine($"{o.Info.Description}\n\n" +
                                  "  /regserver      register the COM server (run as Administrator)\n" +
                                  "  /unregserver    remove the registration\n" +
                                  "  --config <file> tag configuration (default: tags.yaml next to the exe,\n" +
                                  "                  else emulators/common/tags.yaml, else built-in tags)\n" +
                                  "  --verbose       log every client call\n" +
                                  "  (no argument)   run the server in this console; COM clients connect to it.");
                return 0;
            }
            if (Has("regserver"))
            {
                try
                {
                    Registrar.Register(o.Info, exe);
                    Console.WriteLine($"Registered {o.Info.ProgId} {o.Info.Clsid:B} -> {exe}");
                    return 0;
                }
                catch (UnauthorizedAccessException)
                {
                    Console.Error.WriteLine("Access denied: run this command from an Administrator prompt.");
                    return 5;
                }
            }
            if (Has("unregserver"))
            {
                try
                {
                    Registrar.Unregister(o.Info, exe);
                    Console.WriteLine($"Unregistered {o.Info.ProgId}");
                    return 0;
                }
                catch (UnauthorizedAccessException)
                {
                    Console.Error.WriteLine("Access denied: run this command from an Administrator prompt.");
                    return 5;
                }
            }

            Log.Verbose = Has("verbose", "v");
            var embedded = Has("embedding");

            // Allow any authenticated or anonymous caller; launch/access permissions in the registry
            // (dcomcnfg) still apply to activation. Must happen before any marshalling.
            var hr = NativeMethods.CoInitializeSecurity(IntPtr.Zero, -1, IntPtr.Zero, IntPtr.Zero,
                NativeMethods.RPC_C_AUTHN_LEVEL_NONE, NativeMethods.RPC_C_IMP_LEVEL_IDENTIFY, IntPtr.Zero,
                NativeMethods.EOAC_NONE, IntPtr.Zero);
            if (hr < 0) Log.Warn($"CoInitializeSecurity returned 0x{hr:X8} (continuing with default security)");

            TagDatabase db;
            try { db = TagDatabase.Load(Value("config")); }
            catch (Exception ex)
            {
                Log.Error("Cannot load tag configuration: " + ex.Message);
                return 2;
            }
            Log.Info($"{o.Info.Description}  ProgID={o.Info.ProgId}  CLSID={o.Info.Clsid:B}");
            Log.Info($"Tags: {db.Tags.Count} from {db.Source}; update {db.UpdateMs} ms");
            if (!Registrar.IsRegistered(o.Info))
                Log.Warn("Not registered yet. Run once as Administrator:  " + System.IO.Path.GetFileName(exe) + " /regserver");

            var factory = new ClassFactory(() => o.CreateServer(db));
            var clsid = o.Info.Clsid;
            hr = NativeMethods.CoRegisterClassObject(ref clsid, factory, NativeMethods.CLSCTX_LOCAL_SERVER,
                NativeMethods.REGCLS_MULTIPLEUSE | NativeMethods.REGCLS_SUSPENDED, out var cookie);
            if (hr < 0)
            {
                Log.Error($"CoRegisterClassObject failed 0x{hr:X8}");
                return 3;
            }
            NativeMethods.CoResumeClassObjects();
            Log.Info(embedded ? "Started by COM (-Embedding); exits when the last client disconnects."
                              : "Running. Press Q or Ctrl+C to stop.");

            var stop = new ManualResetEvent(false);
            Console.CancelKeyPress += (s, e) => { e.Cancel = true; stop.Set(); };

            if (!embedded)
            {
                var keys = new Thread(() =>
                {
                    try
                    {
                        while (true)
                        {
                            var k = Console.ReadKey(true);
                            if (k.Key == ConsoleKey.Q || k.Key == ConsoleKey.Escape) { stop.Set(); return; }
                            if (k.Key == ConsoleKey.V) { Log.Verbose = !Log.Verbose; Log.Info("Verbose " + (Log.Verbose ? "on" : "off")); }
                        }
                    }
                    catch { /* no interactive console */ }
                }) { IsBackground = true };
                keys.Start();
            }

            var started = DateTime.UtcNow;
            var idleSince = DateTime.UtcNow;
            var lastStatus = DateTime.MinValue;
            while (!stop.WaitOne(1000))
            {
                if ((DateTime.UtcNow - lastStatus).TotalSeconds >= 10 && o.Status != null)
                {
                    lastStatus = DateTime.UtcNow;
                    Log.Info(o.Status());
                }
                if (embedded)
                {
                    GC.Collect();
                    GC.WaitForPendingFinalizers();
                    if (ServerLifetime.LiveCount > 0 || ServerLifetime.Locked) idleSince = DateTime.UtcNow;
                    else if ((DateTime.UtcNow - idleSince).TotalSeconds > 15 && (DateTime.UtcNow - started).TotalSeconds > 30)
                    {
                        Log.Info("No clients left, exiting.");
                        break;
                    }
                }
            }

            NativeMethods.CoRevokeClassObject(cookie);
            try { o.BroadcastShutdown?.Invoke("Emulator is shutting down"); }
            catch (Exception ex) { Log.Warn("Shutdown notification failed: " + ex.Message); }
            Log.Info("Stopped.");
            return 0;
        }
    }
}
