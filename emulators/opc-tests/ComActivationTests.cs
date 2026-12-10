using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using OpcClassic.Common.Interop;

namespace OpcClassic.Tests
{
    /// <summary>
    /// Real DCOM activation of the registered servers (out-of-process). Uses only interfaces that Windows
    /// can marshal without the OPC Core Components (IUnknown, IConnectionPointContainer); OPC interfaces
    /// are checked too and reported as informational when the OPC proxy/stubs are not installed.
    /// </summary>
    internal static class ComActivationTests
    {
        public static void Run()
        {
            Check("OTEmulator.OpcDa.1", typeof(IOPCServer));
            Check("OTEmulator.OpcHda.1", typeof(IOPCHDA_Server));
        }

        private static void Check(string progId, Type opcInterface)
        {
            T.Run("COM activation " + progId, () =>
            {
                var type = Type.GetTypeFromProgID(progId, false);
                T.Check(type != null, "ProgID resolves to a CLSID");
                if (type == null) return;
                var obj = Activator.CreateInstance(type);
                T.Check(obj != null && Marshal.IsComObject(obj), "out-of-process instance created (server exe launched by COM)");

                var cpc = obj as IConnectionPointContainer;
                T.Check(cpc != null, "IConnectionPointContainer across processes");
                if (cpc != null)
                {
                    var iid = typeof(IOPCShutdown).GUID;
                    IConnectionPoint cp = null;
                    try { cpc.FindConnectionPoint(ref iid, out cp); } catch (Exception ex) { Console.WriteLine("    " + ex.Message); }
                    T.Check(cp != null, "FindConnectionPoint(IOPCShutdown)");
                    if (cp != null)
                    {
                        cp.GetConnectionInterface(out var got);
                        T.Eq(iid, got, "connection point interface");
                        Marshal.ReleaseComObject(cp);
                    }
                }

                var unk = Marshal.GetIUnknownForObject(obj);
                var opcIid = opcInterface.GUID;
                var hr = Marshal.QueryInterface(unk, ref opcIid, out var p);
                Console.WriteLine(hr >= 0
                    ? $"  info {opcInterface.Name} reachable across processes (OPC proxy/stubs installed)"
                    : $"  info {opcInterface.Name} QI returned 0x{hr:X8} (expected without OPC Core Components)");
                if (p != IntPtr.Zero) Marshal.Release(p);
                Marshal.Release(unk);
                Marshal.ReleaseComObject(obj);
            });
        }
    }
}
