using System;
using System.Runtime.InteropServices;

namespace OpcClassic.Common.Interop
{
    public static class NativeMethods
    {
        public const uint CLSCTX_LOCAL_SERVER = 4;
        public const uint REGCLS_MULTIPLEUSE = 1, REGCLS_SUSPENDED = 4;
        public const uint RPC_C_AUTHN_LEVEL_NONE = 1, RPC_C_IMP_LEVEL_IDENTIFY = 2, EOAC_NONE = 0;
        public const int RPC_E_TOO_LATE = unchecked((int)0x80010119);

        [DllImport("ole32.dll")]
        public static extern int CoRegisterClassObject(ref Guid rclsid, [MarshalAs(UnmanagedType.IUnknown)] object pUnk,
            uint dwClsContext, uint flags, out uint lpdwRegister);

        [DllImport("ole32.dll")]
        public static extern int CoRevokeClassObject(uint dwRegister);

        [DllImport("ole32.dll")]
        public static extern int CoResumeClassObjects();

        [DllImport("ole32.dll")]
        public static extern int CoInitializeSecurity(IntPtr pSecDesc, int cAuthSvc, IntPtr asAuthSvc, IntPtr pReserved1,
            uint dwAuthnLevel, uint dwImpLevel, IntPtr pAuthList, uint dwCapabilities, IntPtr pReserved3);

        [DllImport("oleaut32.dll")]
        public static extern int VariantClear(IntPtr pvarg);
    }
}
