using System;
using System.Runtime.InteropServices;
using OpcClassic.Common.Interop;

namespace OpcClassic.Common.ComServer
{
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class ClassFactory : IClassFactory
    {
        private readonly Func<object> _create;

        public ClassFactory(Func<object> create) { _create = create; }

        public int CreateInstance(IntPtr pUnkOuter, ref Guid riid, out IntPtr ppvObject)
        {
            ppvObject = IntPtr.Zero;
            if (pUnkOuter != IntPtr.Zero) return HR.CLASS_E_NOAGGREGATION;
            try
            {
                var obj = _create();
                return ComMem.QueryInterface(obj, ref riid, out ppvObject);
            }
            catch (Exception ex)
            {
                Log.Error("CreateInstance failed: " + ex);
                return HR.E_FAIL;
            }
        }

        public int LockServer(bool fLock)
        {
            ServerLifetime.Lock(fLock);
            return HR.S_OK;
        }
    }
}
